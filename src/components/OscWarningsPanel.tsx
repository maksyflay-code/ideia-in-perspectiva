import type { OscWarning } from "@/lib/osc-warning";
import type { Network } from "@/lib/network.types";

export default function OscWarningsPanel({ warnings, network, onFocus }: {
  warnings: OscWarning[];
  network: Network;
  onFocus: (lng: number, lat: number) => void;
}) {
  const visible = warnings.filter((w) => network.links.some((l) => l.id === w.linkId));
  return <section aria-label="Avisos de supervisão OSC" className="mb-3 border-b pb-3">
    <p className="mb-2 px-1 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Avisos de supervisão OSC ({visible.length})</p>
    <p className="mb-2 px-1 text-xs text-muted-foreground">Supervisão separada da Line; não altera a cor da ligação nem abre Rompimentos.</p>
    {!visible.length && <p className="px-1 text-xs text-muted-foreground">Nenhum aviso nos OSC confirmados de FSA ↔ Serrinha.</p>}
    {visible.map((w) => {
      const link = network.links.find((l) => l.id === w.linkId)!;
      const a = network.pops.find((p) => p.id === link.from_pop), b = network.pops.find((p) => p.id === link.to_pop);
      return <button key={w.linkId} className="mb-1 w-full rounded-md border px-2 py-1.5 text-left text-xs hover:bg-muted"
        onClick={() => a && b && onFocus((a.lng + b.lng) / 2, (a.lat + b.lat) / 2)}>
        <span className="block font-medium">{a?.name.replace(/^padtec-/, "")} ↔ {b?.name.replace(/^padtec-/, "")}</span>
        <span className={`block font-medium ${w.state === "down" ? "text-standby" : "text-muted-foreground"}`}>{w.state === "down" ? "OSC caído" : "OSC sem leitura válida"}</span>
        {w.endpoints.map((e) => <span key={e.label} className="block text-muted-foreground">{e.label}: {e.state === "down" ? "alarme ativo" : e.state === "up" ? "sem alarme" : "sem leitura válida"}</span>)}
      </button>;
    })}
  </section>;
}