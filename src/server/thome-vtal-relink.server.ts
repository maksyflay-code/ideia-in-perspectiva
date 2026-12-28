import type { Db } from "./db.server";
import { queryZabbix } from "./zabbix.server";
import { planThomeVtalRelink, THOME_VTAL_HOSTS, type DciLiveItem } from "@/lib/thome-vtal-relink";

async function liveItems() {
  const hosts = (await queryZabbix("host.get", { output: ["hostid", "host"], filter: { host: [...THOME_VTAL_HOSTS] } })) as { hostid: string; host: string }[];
  if (hosts.length !== 2) throw new Error("Os hosts dci-datacom-thome e dci-datacom-vtal1 precisam existir no Zabbix");
  return (await queryZabbix("item.get", {
    output: ["itemid", "name", "key_", "lastvalue", "lastclock", "status", "state"],
    hostids: hosts.map((h) => h.hostid), search: { key_: "dwdmDMOS.osc.operStatus" },
    selectHosts: ["host"], selectValueMap: "extend",
  })) as DciLiveItem[];
}

function plan(d: Db, items: DciLiveItem[]) {
  const pops = d.prepare("SELECT id, name FROM pops").all() as { id: number; name: string }[];
  const links = d.prepare("SELECT id, from_pop, to_pop, zabbix_host, zabbix_item, monitor_kind FROM links ORDER BY id").all() as Parameters<typeof planThomeVtalRelink>[1];
  return planThomeVtalRelink(pops, links, items);
}

export async function previewThomeVtalRelink(d: Db) {
  return { row: plan(d, await liveItems()), updated: 0 };
}

/** Applies only an unambiguous two-ended match, transactionally, preserving notes and distance. */
export async function applyThomeVtalRelink(d: Db) {
  const items = await liveItems();
  d.exec("BEGIN IMMEDIATE");
  try {
    const before = plan(d, items);
    let updated = 0;
    if (before.state === "ready" && before.linkId !== null && before.items.length === 2) {
      d.prepare("UPDATE links SET zabbix_host=?, zabbix_item=?, monitor_kind='dci_osc_pair', optical_down_value='' WHERE id=?")
        .run(before.items.map((item) => item.host).join(","), before.items.map((item) => item.itemid).join(","), before.linkId);
      updated = 1;
    }
    const row = plan(d, items);
    d.exec("COMMIT");
    return { row, updated };
  } catch (error) {
    d.exec("ROLLBACK");
    throw error;
  }
}
