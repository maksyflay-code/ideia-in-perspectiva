/** Optical attenuation/loss alarms of every DWDM brand, parsed from trigger text; browser-safe, no network calls. */
export type DwdmBrand = "Padtec" | "ECI" | "Parks" | "Datacom";
export type PadtecAttenuation = { pop: string; brand: DwdmBrand; site: string; equipment: string; channel: string; peer: string; route: "trabalho" | "proteção" | ""; text: string; severity: number };

const MARGIN = /margem de seguran[çc]a|acima do limiar|threshold|limiar|atenua|\bloss\b|sem luz|rx power|pot[êe]ncia/i;
const BRANDS: [RegExp, DwdmBrand][] = [[/^padtec-/i, "Padtec"], [/^eci-/i, "ECI"], [/^parks-/i, "Parks"], [/^dci-datacom-/i, "Datacom"]];

export function padtecAttenuation(byName: Record<string, { problems: { name: string; severity: number }[] }> | undefined): PadtecAttenuation[] {
  const out: PadtecAttenuation[] = [];
  for (const [pop, s] of Object.entries(byName ?? {})) {
    const b = BRANDS.find(([re]) => re.test(pop));
    if (!b) continue;
    for (const p of s.problems) {
      if (!MARGIN.test(p.name)) continue;
      const pad = /^POP:/i.test(p.name);
      const parts = p.name.replace(/^POP:\s*/, "").split(/\s+-\s+/);
      const ch = /CH\s?(\d+)(?:\s*<>\s*(\S+))?/i.exec(p.name);
      const line = /Line\s?(\d)/i.exec(p.name);
      out.push({
        pop, brand: b[1],
        site: pad ? parts[0] ?? pop : pop.replace(b[0], ""),
        equipment: pad ? parts[1] ?? "" : parts.length > 1 ? parts.slice(0, -1).join(" - ") : "",
        channel: ch ? `CH${ch[1]}` : line ? `Line ${line[1]}` : "",
        peer: ch?.[2] ?? (pad && parts.length > 4 && /^CH\d+$/i.test(parts[2] ?? "") ? parts[3]! : ""),
        route: /rota de prote/i.test(p.name) ? "proteção" : /rota de trabalho/i.test(p.name) ? "trabalho" : "",
        text: parts.at(-1) ?? p.name, severity: p.severity,
      });
    }
  }
  return out.sort((a, b) => b.severity - a.severity || a.site.localeCompare(b.site));
}
