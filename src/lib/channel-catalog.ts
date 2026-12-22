import { findHops } from "./attenuation-path";

type CatalogPop = { id: number; name: string };
type CatalogLink = { id: number; from_pop: number; to_pop: number };

/**
 * Channel ends read from Zabbix item names (both ends name each other).
 * No equipment in the middle reports the channel, so the path between the ends is only a suggestion.
 * Each end lists the accepted technical names, preferred first.
 */
const padtec = (...sites: string[]) => sites.map((s) => `padtec-${s}`);
export const ZABBIX_CHANNELS: { name: string; a: string[]; b: string[]; protected?: boolean }[] = [
  { name: "CH14 FSA ↔ Cafarnaum", a: ["eci-fsa"], b: ["eci-cafarnaum"] },
  { name: "CH16 Cafarnaum ↔ Jacobina", a: ["eci-cafarnaum"], b: ["eci-jacobina"] },
  { name: "CH16 Jacobina ↔ Serrinha", a: ["eci-jacobina"], b: ["eci-serrinha"] },
  { name: "CH18 FSA ↔ Cafarnaum", a: ["eci-fsa"], b: ["eci-cafarnaum"] },
  { name: "CH21 Serrinha ↔ Baixa Grande", a: padtec("serrinha"), b: padtec("baixagrande", "bxg") },
  { name: "CH22 Jacobina ↔ Serrinha", a: ["eci-jacobina"], b: ["eci-serrinha"] },
  { name: "CH26 Euclides ↔ Cícero Dantas", a: padtec("euclides", "euclidesdacunha"), b: padtec("cicero", "cicerodantas"), protected: true },
  { name: "CH29 Serrinha ↔ Tucano", a: padtec("serrinha"), b: padtec("tucano"), protected: true },
  { name: "CH31 Irecê ↔ Jacobina", a: ["dci-datacom-irece"], b: ["dci-datacom-jacobina"], protected: true },
  { name: "CH35 Feira ↔ Serrinha", a: padtec("fsa", "feiradesantana", "feira"), b: padtec("serrinha") },
  { name: "CH35 Serrinha ↔ Juazeiro", a: padtec("serrinha"), b: padtec("juazeiro"), protected: true },
  { name: "CH39 Bonfim ↔ Jacobina", a: ["dci-datacom-bonfim"], b: ["dci-datacom-jacobina"], protected: true },
  { name: "CH40 Feira ↔ Telxius", a: padtec("fsa", "feiradesantana", "feira"), b: padtec("telxius") },
];
/** Seen in Zabbix, but the far end is an abbreviation nobody confirmed; never registered automatically. */
export const UNRESOLVED_CHANNELS = ["CH40 Jacuípe ↔ LFS", "CH48 Telxius ↔ JPE"];

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const isDwdm = (name: string) => /^(padtec-|eci-|dci-)/.test(name);

export type PlannedChannel = { name: string; primary_path: number[]; secondary_path: number[]; notes: string };
export type ChannelPlan = { planned: PlannedChannel[]; existing: string[]; skipped: { name: string; reason: string }[] };

/**
 * Suggests each channel's path as the fewest registered DWDM spans between its two confirmed ends,
 * and for protected channels a reserve path that shares no span with it. A channel already registered
 * under the same name is left untouched so a corrected path is never overwritten.
 */
export function planZabbixChannels(pops: CatalogPop[], links: CatalogLink[], existingNames: string[]): ChannelPlan {
  const plan: ChannelPlan = { planned: [], existing: [], skipped: [] };
  const have = new Set(existingNames.map(norm));
  const dwdm = new Set(pops.filter((p) => isDwdm(p.name)).map((p) => p.id));
  const spans = links.filter((l) => dwdm.has(l.from_pop) && dwdm.has(l.to_pop));
  const resolve = (names: string[]) => {
    for (const n of names) {
      const found = pops.filter((p) => norm(p.name) === norm(n));
      if (found.length) return found;
    }
    return [];
  };
  for (const c of ZABBIX_CHANNELS) {
    if (have.has(norm(c.name))) { plan.existing.push(c.name); continue; }
    const from = resolve(c.a), to = resolve(c.b);
    const a = from[0], b = to[0];
    if (from.length !== 1 || to.length !== 1 || !a || !b) {
      const bad = from.length !== 1 ? c.a[0] : c.b[0];
      plan.skipped.push({ name: c.name, reason: `ponto ${bad} ${(from.length !== 1 ? from : to).length ? "duplicado" : "não cadastrado"}` });
      continue;
    }
    const toPath = (hops: ReturnType<typeof findHops>) => (hops ? [a.id, ...hops.map((h) => h.to)] : []);
    const first = findHops(spans, [a.id], [b.id]);
    const used = new Set((first ?? []).flatMap((h) => h.linkIds));
    const second = c.protected && first ? findHops(spans.filter((l) => !used.has(l.id)), [a.id], [b.id]) : null;
    plan.planned.push({
      name: c.name,
      primary_path: first ? toPath(first) : [a.id, b.id],
      secondary_path: toPath(second),
      notes: first
        ? "Pontas vistas no Zabbix; caminho sugerido pelo menor número de trechos cadastrados."
        : "Pontas vistas no Zabbix; nenhum caminho cadastrado entre elas.",
    });
  }
  return plan;
}
