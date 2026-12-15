import type { Db } from "@/server/db.server";
import type { Link } from "@/lib/network.types";
import { matchLagMembers } from "@/lib/lag-members";
import { queryZabbix } from "@/server/zabbix.server";

export type LagProposal = {
  linkId: number; from: string; to: string; host: string; lag: string;
  members: { itemid: string; name: string; rx: string }[]; current: string[];
};

type Item = { itemid: string; hostid: string; name: string; key_: string; lastvalue: string };

async function lagContext(db: Db) {
  const links = (db.prepare(`SELECT l.*, a.name AS a_name, b.name AS b_name FROM links l
    JOIN pops a ON a.id=l.from_pop JOIN pops b ON b.id=l.to_pop
    WHERE (l.monitor_kind='interface' OR l.monitor_kind IS NULL) AND l.zabbix_item<>''`).all() as (Link & { a_name: string; b_name: string; rx_items: string })[])
    .filter((l) => l.a_name.startsWith("sw-") && l.b_name.startsWith("sw-") && /^\d+$/.test(l.zabbix_item.trim()));
  if (!links.length) return { links, ports: new Map<string, Item>(), rxByHost: new Map<string, Item[]>() };
  const ports = await queryZabbix("item.get", { output: ["itemid", "hostid", "name", "key_", "lastvalue"], itemids: links.map((l) => l.zabbix_item.trim()) }) as Item[];
  const lagPorts = ports.filter((p) => /interface\s+lag-\d+/i.test(p.name));
  const hostids = [...new Set(lagPorts.map((p) => p.hostid))];
  const rx = hostids.length ? await queryZabbix("item.get", {
    output: ["itemid", "hostid", "name", "key_", "lastvalue"], hostids, search: { key_: "laneRxPower" }, filter: { status: 0 },
  }) as Item[] : [];
  const rxByHost = new Map<string, Item[]>();
  for (const item of rx) rxByHost.set(item.hostid, [...(rxByHost.get(item.hostid) ?? []), item]);
  return { links, ports: new Map(lagPorts.map((p) => [p.itemid, p])), rxByHost };
}

/** Proposals only: names suggest membership, so an admin confirms before anything is saved. */
export async function proposeLagRx(db: Db): Promise<LagProposal[]> {
  const { links, ports, rxByHost } = await lagContext(db);
  const out: LagProposal[] = [];
  for (const link of links) {
    const port = ports.get(link.zabbix_item.trim());
    if (!port) continue;
    const members = matchLagMembers(port.name, rxByHost.get(port.hostid) ?? []) as Item[];
    out.push({
      linkId: link.id, from: link.a_name, to: link.b_name, host: link.zabbix_host,
      lag: port.name.replace(/:[^:]*$/, ""),
      members: members.map((m) => ({ itemid: m.itemid, name: m.name.replace(/:[^:]*$/, ""), rx: m.lastvalue })),
      current: (link.rx_items ?? "").split(",").filter(Boolean),
    });
  }
  return out;
}

/** Saves only Rx items re-validated live as laneRxPower on the same host as the link's LAG port. Status monitoring is untouched. */
export async function applyLagRx(db: Db, selections: { linkId: number; itemids: string[] }[]) {
  const { links, ports, rxByHost } = await lagContext(db);
  const byId = new Map(links.map((l) => [l.id, l]));
  const valid: { linkId: number; ids: string }[] = [];
  for (const s of selections) {
    const link = byId.get(s.linkId);
    const port = link && ports.get(link.zabbix_item.trim());
    if (!link || !port) throw new Error(`Ligação ${s.linkId} não é uma LAG de switch`);
    const allowed = new Set((rxByHost.get(port.hostid) ?? []).map((i) => i.itemid));
    if (!s.itemids.every((id) => allowed.has(id))) throw new Error(`Porta inválida para ${link.a_name} ↔ ${link.b_name}`);
    valid.push({ linkId: s.linkId, ids: [...new Set(s.itemids)].join(",") });
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    const stmt = db.prepare("UPDATE links SET rx_items=? WHERE id=?");
    for (const v of valid) stmt.run(v.ids, v.linkId);
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
  return { updated: valid.length };
}
