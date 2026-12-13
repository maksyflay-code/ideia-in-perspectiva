import type { Network } from "@/lib/network.types";
import { mapLabel } from "@/lib/map-layout";
import { repairDelta, type Outage, type OutagesResult } from "@/lib/outages";

const dateTime = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
});
const when = (seconds: number) => dateTime.format(new Date(seconds * 1000));
const rx = (value: number) => `${value.toFixed(2).replace(".", ",")} dBm`;
const name = (value: string) => mapLabel(value).replace("\n", " ");

export default function OutagesPanel({
  data,
  network,
  onFocus,
}: {
  data: OutagesResult | undefined;
  network: Network;
  onFocus: (lng: number, lat: number) => void;
}) {
  const entries = (list: Outage[]) => list.flatMap((outage) => {
    const link = network.links.find((item) => item.id === outage.linkId);
    if (!link) return [];
    const from = network.pops.find((pop) => pop.id === link.from_pop);
    const to = network.pops.find((pop) => pop.id === link.to_pop);
    return from && to ? [{ outage, from, to }] : [];
  });
  const active = entries(data?.active ?? []);
  const recovered = entries(data?.recovered ?? []);

  return (
    <section aria-label="Rompimentos" className="mb-3 border-b pb-3">
      <p className="mb-2 px-1 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
        Rompimentos ({active.length})
      </p>
      {data?.error && <p className="px-1 text-xs text-destructive">{data.error}</p>}
      {!data && <p className="px-1 text-xs text-muted-foreground">Consultando os trechos…</p>}
      {data && !data.error && !active.length && (
        <p className="px-1 text-xs text-muted-foreground">Nenhum trecho rompido no momento.</p>
      )}
      {active.map(({ outage, from, to }) => (
        <button
          key={outage.id}
          onClick={() => onFocus((from.lng + to.lng) / 2, (from.lat + to.lat) / 2)}
          className="mb-1 w-full rounded-md border border-destructive/60 px-2 py-1.5 text-left text-xs hover:bg-muted"
        >
          <span className="flex items-center gap-2">
            <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-destructive" />
            <span className="min-w-0 truncate font-medium">{name(from.name)} ↔ {name(to.name)}</span>
          </span>
          <span className="block text-destructive">Desde {when(outage.startedAt)}</span>
          <span className="block text-muted-foreground">{outage.message}</span>
        </button>
      ))}
      {recovered.length > 0 && (
        <div className="mt-3">
          <p className="mb-2 px-1 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Reparos recentes</p>
          {recovered.map(({ outage, from, to }) => {
            const delta = repairDelta(outage.before, outage.after);
            return (
              <button
                key={outage.id}
                onClick={() => onFocus((from.lng + to.lng) / 2, (from.lat + to.lat) / 2)}
                className="mb-2 w-full rounded-md border px-2 py-1.5 text-left text-xs hover:bg-muted"
              >
                <span className="flex items-center gap-2">
                  <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-online" />
                  <span className="min-w-0 truncate font-medium">{name(from.name)} ↔ {name(to.name)}</span>
                </span>
                <span className="block text-online">Normalizado em {when(outage.recoveredAt ?? outage.startedAt)}</span>
                <span className="mt-1 grid grid-cols-2 gap-2">
                  <span>Antes da falha<br /><strong className="font-mono">{outage.before ? rx(outage.before.rx) : "Sem histórico"}</strong></span>
                  <span>Depois do reparo<br /><strong className="font-mono">{outage.after ? rx(outage.after.rx) : "Sem leitura"}</strong></span>
                </span>
                {delta !== null && (
                  <span className={`mt-1 block font-medium ${delta >= 0 ? "text-online" : "text-standby"}`}>
                    {delta >= 0 ? "Melhorou" : "Piorou"} {Math.abs(delta).toFixed(2).replace(".", ",")} dB
                  </span>
                )}
                {outage.threshold !== null && <span className="block text-muted-foreground">Limite {rx(outage.threshold)}</span>}
                {(outage.host || outage.port) && <span className="block truncate text-muted-foreground">{outage.host}{outage.host && outage.port ? " · " : ""}{outage.port}</span>}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
