import type { InterfaceItem } from "./link-status";
import type { Link, Pop } from "./network.types";

type NamedItem = InterfaceItem & { name?: string };
type Site = Pick<Pop, "id" | "name">;

/** Only the saved monitor identifies the confirmed Vivo circuit, never a host-wide alarm. */
export function vivoRepair(link: Link, pops: Site[], items: NamedItem[]): string | undefined {
  const endpoints = [link.from_pop, link.to_pop].map((id) => pops.find((p) => p.id === id)?.name);
  const switchPair = endpoints.includes("sw-fsa1") && (endpoints.includes("sw-vtal") || endpoints.includes("sw-telxius1"));
  const padtecPair = endpoints.includes("padtec-fsa") && endpoints.includes("padtec-telxius");
  if (!switchPair && !padtecPair) return undefined;
  const ids = link.zabbix_item.split(",").map((id) => id.trim());
  if (!ids.length || ids.some((id) => !/^\d+$/.test(id))) return undefined;
  const matches = ids.every((id) => {
    const item = items.find((i) => i.itemid === id);
    if (!item || !item.hosts.some((h) => h.host === link.zabbix_host.trim())) return false;
    const name = item.name ?? "";
    if (switchPair) return ["sw-vtal", "sw-fsa1", "sw-telxius1"].includes(link.zabbix_host.trim()) && /\bVIA[\s_-]+VIVO\b/i.test(name);
    // The screenshot explicitly identifies this CH40 as Tely. A Loss/OSC alarm alone does not identify it.
    return link.zabbix_host.trim() === "Padtec - Servidor" && /\bCH40\b/i.test(name) && /\bTELY\b/i.test(name)
      && /\b(?:TELXIUS|FSA)\b/i.test(name);
  });
  return matches ? "Reparo Tely" : undefined;
}

/** Confirmed incident responsibility replaces the previous repair label, preserving other observations. */
export function linkRepairNote(link: Pick<Link, "notes">, repair?: string): string {
  const saved = link.notes?.trim() ?? "";
  if (repair === "Reparo Tely" && /reparo\s+voanet/i.test(saved)) {
    return saved.replace(/reparo\s+voanet/gi, "Reparo Tely");
  }
  if (repair === "Reparo Virtex" && /reparo\s+(?:voanet|tely|brisanet|virtex|lear)/i.test(saved)) {
    return saved.replace(/reparo\s+(?:voanet|tely|brisanet|virtex|lear)/gi, "Reparo Virtex");
  }
  return [...new Set([saved, repair?.trim() ?? ""].filter(Boolean))].join(" · ");
}