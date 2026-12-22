import type { Db } from "./db.server";
import { queryZabbix } from "./zabbix.server";
import { planEciRelink, type EciLiveItem } from "@/lib/eci-relink";

async function liveItems() {
  const hosts = (await queryZabbix("host.get", { output: ["hostid", "host"], search: { host: "eci-" }, startSearch: true })) as { hostid: string; host: string }[];
  const eci = hosts.filter((h) => h.host.startsWith("eci-"));
  if (!eci.length) throw new Error("Nenhum equipamento ECI encontrado no Zabbix");
  return (await queryZabbix("item.get", {
    output: ["itemid", "name", "key_", "lastvalue"], hostids: eci.map((h) => h.hostid),
    selectHosts: ["host"], selectValueMap: "extend",
  })) as EciLiveItem[];
}

function plan(d: Db, items: EciLiveItem[]) {
  const pops = d.prepare("SELECT id, name FROM pops").all() as { id: number; name: string }[];
  const links = d.prepare("SELECT id, from_pop, to_pop, zabbix_host, zabbix_item, monitor_kind FROM links ORDER BY id").all() as Parameters<typeof planEciRelink>[1];
  return planEciRelink(pops, links, items);
}

/** Read-only: shows what each gray ECI span would be reconnected to. */
export async function previewEciRelink(d: Db) {
  return { rows: plan(d, await liveItems()), updated: 0 };
}

/** Switches only the spans whose new item was matched unambiguously; distance, notes and Rx ports are preserved. */
export async function applyEciRelink(d: Db) {
  const items = await liveItems();
  d.exec("BEGIN IMMEDIATE");
  try {
    const rows = plan(d, items);
    const update = d.prepare("UPDATE links SET zabbix_host=?, zabbix_item=?, monitor_kind='interface' WHERE id=?");
    let updated = 0;
    for (const r of rows) if (r.state === "ready" && r.linkId !== null && r.item) { update.run(r.host, r.item.itemid, r.linkId); updated++; }
    const after = plan(d, items);
    d.exec("COMMIT");
    return { rows: after, updated };
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
}
