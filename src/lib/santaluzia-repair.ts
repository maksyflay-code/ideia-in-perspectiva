import { interfaceStatus, type InterfaceItem } from "./link-status";
import { PADTEC_MONITOR_HOST, SANTA_LUZIA_PAF_ALARMS } from "./optical-status";
import type { Link, Pop } from "./network.types";

/** OSC of the DCI Datacom in Santa Luzia (towards Patos), validated against the live Zabbix item. */
export const SANTA_LUZIA_OSC = { item: "194280", host: "dci-datacom-santaluzia", key: "dwdmDMOS.osc.operStatus[1,1,2]" };
/** Reception of the same DCI towards Patos: -40 dBm or less means no light. The old amplifier input item no longer exists in Zabbix. */
export const SANTA_LUZIA_LINE_RX = { item: "194276", host: "dci-datacom-santaluzia", key: "dwdmDMOS.osc.rxPower[1,1,2]" };
export const SANTA_LUZIA_REPAIR_ITEMS = [SANTA_LUZIA_OSC.item, SANTA_LUZIA_LINE_RX.item, ...SANTA_LUZIA_PAF_ALARMS.map((a) => a.item)];

const site = (name: string) => {
  const n = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/^(padtec|sw)/, "");
  return n === "santaluzia" || n === "slz" ? "slz" : n === "paf" || n === "pauloafonso" ? "paf" : "";
};

/** Padtec or switch link whose two ends are Santa Luzia and Paulo Afonso. */
export function isSantaLuziaPafLink(link: Link, pops: Pick<Pop, "id" | "name">[]) {
  const ends = [link.from_pop, link.to_pop].map((id) => pops.find((p) => p.id === id)?.name ?? "");
  if (!ends.every((n) => /^(padtec|sw)-/i.test(n))) return false;
  const sites = ends.map(site);
  return sites.includes("slz") && sites.includes("paf");
}

/**
 * Owner rule: DCI Datacom of Santa Luzia alarmed (OSC down or Line without light) -> Tely; only the TM800 alarmed -> Brisanet.
 * Unknown or stale readings never name a responsible party.
 */
export function santaLuziaPafRepair(items: InterfaceItem[], now = Date.now()): "Reparo Tely" | "Reparo Brisanet" | null {
  const osc = interfaceStatus(items.find((i) => i.itemid === SANTA_LUZIA_OSC.item && i.key_ === SANTA_LUZIA_OSC.key), SANTA_LUZIA_OSC.host, now).state;
  const rx = items.find((i) => i.itemid === SANTA_LUZIA_LINE_RX.item && i.key_ === SANTA_LUZIA_LINE_RX.key && i.hosts.some((h) => h.host === SANTA_LUZIA_LINE_RX.host));
  const dbm = rx && rx.status === "0" && rx.state === "0" && Number(rx.lastclock) > 0 && now / 1000 - Number(rx.lastclock) <= 300 && rx.lastvalue.trim() !== "" ? Number(rx.lastvalue) : NaN;
  const line = Number.isFinite(dbm) ? (dbm <= -40 ? "down" : "up") : "unknown";
  if (osc === "down" || line === "down") return "Reparo Tely";
  if (osc !== "up" || line !== "up") return null;
  const tm800 = SANTA_LUZIA_PAF_ALARMS.some((a) => {
    const i = items.find((x) => x.itemid === a.item && x.key_ === a.key);
    return !!i && i.hosts.some((h) => h.host === PADTEC_MONITOR_HOST) && i.status === "0" && i.state === "0"
      && Number(i.lastclock) > 0 && now / 1000 - Number(i.lastclock) <= 300 && i.lastvalue === "1";
  });
  return tm800 ? "Reparo Brisanet" : null;
}
