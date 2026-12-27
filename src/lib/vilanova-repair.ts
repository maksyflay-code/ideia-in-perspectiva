import type { Link, Pop } from "./network.types";
import type { LinkStatus } from "./link-status";

type Site = Pick<Pop, "id" | "name">;
type HostState = { pingDown?: boolean };
const compact = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
const isVilaNova = (name: string) => /^(sw|padtec|dcidatacom)(vilanova|vln)$/.test(compact(name));

/** Display-only responsibility. A single failed exit or missing data never proves isolation. */
export function vilaNovaRepairs(
  links: Link[], pops: Site[], byName: Record<string, HostState>, byLink: Record<string, LinkStatus>,
): Record<string, string> {
  const named = new Map(pops.map((p) => [p.id, p.name]));
  const unreachable = (host: string) => Object.entries(byName).some(([name, state]) => compact(name) === host && state.pingDown === true);
  if (!unreachable("swvilanova") || !unreachable("dcidatacomvilanova")) return {};
  const exits = links.filter((link) => {
    const ends = [named.get(link.from_pop) ?? "", named.get(link.to_pop) ?? ""];
    return ends.every((name) => name.startsWith("sw-")) && ends.some(isVilaNova);
  });
  const neighbors = new Set(exits.map((link) => {
    const other = [named.get(link.from_pop) ?? "", named.get(link.to_pop) ?? ""].find((name) => !isVilaNova(name));
    return compact(other ?? "");
  }));
  if (!["swjuazeiro", "swsousa", "swpicos"].every((name) => neighbors.has(name))) return {};
  // Every registered exit, including parallel cables and additional neighbors, must be confirmed down.
  if (!exits.every((link) => link.zabbix_item.trim() && byLink[String(link.id)]?.state === "down")) return {};
  return Object.fromEntries(links.filter((link) =>
    [named.get(link.from_pop) ?? "", named.get(link.to_pop) ?? ""].some(isVilaNova)
    && byLink[String(link.id)]?.state === "down",
  ).map((link) => [String(link.id), "Reparo Virtex"]));
}