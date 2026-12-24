import { FSA_SERRINHA_OSC, oscLink, oscWarnings } from "@/lib/osc-warning";
import type { InterfaceItem } from "@/lib/link-status";
import type { Link, Pop } from "@/lib/network.types";
import { queryZabbix } from "./zabbix.server";

/** Display-only supervisory warning: never writes or contributes to byLink/outage status. */
export async function readOscWarnings(links: Link[], pops: Pick<Pop, "id" | "name">[]) {
  const link = oscLink(links, pops);
  if (!link) return [];
  try {
    const items = await queryZabbix("item.get", {
      output: ["itemid", "key_", "lastvalue", "lastclock", "status", "state"],
      itemids: FSA_SERRINHA_OSC.map((e) => e.itemid), selectHosts: ["host"],
    }) as InterfaceItem[];
    return oscWarnings(link.id, items);
  } catch {
    return oscWarnings(link.id, []);
  }
}