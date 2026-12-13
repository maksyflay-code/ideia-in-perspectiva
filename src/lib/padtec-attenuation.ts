/** Padtec optical-margin alarms parsed from trigger text; browser-safe, no network calls. */
export type PadtecAttenuation = { pop: string; site: string; equipment: string; channel: string; peer: string; route: "trabalho" | "proteção" | ""; text: string; severity: number };

const MARGIN = /margem de seguran[çc]a|acima do limiar|> ?threshold|atenua/i;

export function padtecAttenuation(byName: Record<string, { problems: { name: string; severity: number }[] }> | undefined): PadtecAttenuation[] {
  const out: PadtecAttenuation[] = [];
  for (const [pop, s] of Object.entries(byName ?? {})) {
    if (!pop.startsWith("padtec-")) continue;
    for (const p of s.problems) {
      if (!MARGIN.test(p.name)) continue;
      const parts = p.name.replace(/^POP:\s*/, "").split(/\s+-\s+/);
      const ch = /CH\s?(\d+)(?:\s*<>\s*(\S+))?/i.exec(p.name);
      out.push({
        pop, site: parts[0] ?? pop, equipment: parts[1] ?? "",
        channel: ch ? `CH${ch[1]}` : "", peer: ch?.[2] ?? (parts.length > 4 && /^CH\d+$/i.test(parts[2] ?? "") ? parts[3]! : ""),
        route: /rota de prote/i.test(p.name) ? "proteção" : /rota de trabalho/i.test(p.name) ? "trabalho" : "",
        text: parts.at(-1) ?? p.name, severity: p.severity,
      });
    }
  }
  return out.sort((a, b) => b.severity - a.severity || a.site.localeCompare(b.site));
}
