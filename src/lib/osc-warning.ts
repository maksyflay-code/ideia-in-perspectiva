import type { InterfaceItem } from "./link-status";
import type { Link, Pop } from "./network.types";

// These two directions were explicitly confirmed by the operator; not an ECI mapping.
export const FSA_SERRINHA_OSC = [
  { itemid: "151296", pop: "padtec-fsa", key: "cardPart2378_alarmDownSFP1.[7186]", label: "FSA · SPVL #7186 · OSC1" },
  { itemid: "151214", pop: "padtec-serrinha", key: "cardPart2378_alarmDownSFP1.[7185]", label: "Serrinha · SPVL #7185 · OSC1" },
] as const;

export type OscWarning = {
  linkId: number;
  state: "down" | "unknown";
  endpoints: { label: string; state: "up" | "down" | "unknown" }[];
};

export function oscLink(links: Link[], pops: Pick<Pop, "id" | "name">[]): Link | undefined {
  const ids = FSA_SERRINHA_OSC.map((endpoint) => pops.filter((p) => p.name === endpoint.pop));
  const a = ids[0], b = ids[1];
  if (a?.length !== 1 || b?.length !== 1) return;
  const candidates = links.filter((l) =>
    (l.from_pop === a[0]!.id && l.to_pop === b[0]!.id) ||
    (l.from_pop === b[0]!.id && l.to_pop === a[0]!.id));
  // Endpoint confirmation must not silently identify one of several parallel cables.
  return candidates.length === 1 ? candidates[0] : undefined;
}

export function oscWarnings(linkId: number, items: InterfaceItem[], now = Date.now()): OscWarning[] {
  const endpoints = FSA_SERRINHA_OSC.map((endpoint) => {
    const item = items.find((i) => i.itemid === endpoint.itemid);
    const clock = Number(item?.lastclock);
    const valid = item && item.key_ === endpoint.key &&
      item.hosts.some((h) => h.host === "Padtec - Servidor") &&
      item.status === "0" && item.state === "0" && Number.isFinite(clock) &&
      clock > 0 && clock <= now / 1000 && now / 1000 - clock <= 300;
    const state = valid && item.lastvalue === "1" ? "down" :
      valid && item.lastvalue === "0" ? "up" : "unknown";
    return { label: endpoint.label, state } as OscWarning["endpoints"][number];
  });
  if (endpoints.every((e) => e.state === "up")) return [];
  return [{ linkId, state: endpoints.some((e) => e.state === "down") ? "down" : "unknown", endpoints }];
}