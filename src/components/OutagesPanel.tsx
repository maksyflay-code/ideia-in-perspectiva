import { ExternalLink } from "lucide-react";
import { zabbixRxHistoryUrl } from "@/lib/zabbix-history";
import type { Network } from "@/lib/network.types";
import { mapLabel } from "@/lib/map-layout";
import { repairDelta, type Outage, type OutagesResult } from "@/lib/outages";
import { linkRepairNote } from "@/lib/vivo-repair";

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
  recoveredLimit,
  repairsOnly = false,
  repairByLink,
}: {
  data: OutagesResult | undefined;
  network: Network;
  onFocus: (lng: number, lat: number) => void;
  recoveredLimit?: number;
  repairsOnly?: boolean;
  repairByLink?: Record<string, string>;
}) {
  const entries = (list: Outage[]) => list.flatMap((outage) => {
    const link = network.links.find((item) => item.id === outage.linkId);
    if (!link) return [];
    const from = network.pops.find((pop) => pop.id === link.from_pop);
    const to = network.pops.find((pop) => pop.id === link.to_pop);
    const repairNote = linkRepairNote(link, repairByLink?.[String(link.id)]);
    return from && to ? [{ outage, from, to, repairNote }] : [];
  });
  const active = entries(data?.active ?? []);
  const recovered = entries(data?.recovered ?? []).sort((a, b) => (b.outage.recoveredAt ?? 0) - (a.outage.recoveredAt ?? 0)).slice(0, recoveredLimit);

  return (
    <section aria-label={repairsOnly ? "Reparos recentes" : "Rompimentos"} className="mb-3 border-b pb-3">
      {!repairsOnly && <>
      <p className="mb-2 px-1 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
        Rompimentos ({active.length})
      </p>
      {data?.error && <p className="px-1 text-xs text-destructive">{data.error}</p>}
      {!data && <p className="px-1 text-xs text-muted-foreground">Consultando os trechos…</p>}
      {data && !data.error && !active.length && (
        <p className="px-1 text-xs text-muted-foreground">Nenhum trecho rompido no momento.</p>
      )}
      {active.map(({ outage, from, to, repairNote }) => (
        <button
          key={outage.id}
          onClick={() => onFocus((from.lng + to.lng) / 2, (from.lat + to.lat) / 2)}
          className="mb-1 w-full rounded-md border border-destructive/60 px-2 py-1.5 text-left text-xs hover:bg-muted"
        >
          <span className="flex items-center gap-2">
            <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-destructive" />
            <span className="min-w-0 truncate font-medium">{name(from.name)} ↔ {name(to.name)}</span>
          </span>
          <span className="block text-destructive">{outage.startExact ? "Desde" : "Detectado pelo mapa em"} {when(outage.startedAt)}</span>
          <span className="block text-muted-foreground">{outage.message}</span>
          {repairNote && <span className="mt-1 block break-words font-medium text-foreground">{repairNote}</span>}
        </button>
      ))}
      </>}
      {repairsOnly && data?.error && <p role="alert" className="text-sm text-destructive">{data.error}</p>}
      {repairsOnly && data && !data.error && !recovered.length && <p className="text-sm text-muted-foreground">Nenhum reparo de switch registrado.</p>}
      {recovered.length > 0 && (
        <div className="mt-3">
          <p className="mb-2 px-1 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Reparos recentes</p>
          {recovered.map(({ outage, from, to }) => {
            const ports = outage.ports.length ? outage.ports : [{
              rxItemId: outage.rxItemId ?? "", host: outage.host, port: outage.port, threshold: outage.threshold,
              before: outage.before, after: outage.after, beforeIsMaximum: outage.beforeIsMaximum,
              ...("current" in outage ? { current: outage.current ?? null } : {}),
            }];
            return (
              <div key={outage.id} className="mb-2 w-full rounded-md border px-2 py-1.5 text-left text-xs">
                <button
                  onClick={() => onFocus((from.lng + to.lng) / 2, (from.lat + to.lat) / 2)}
                  className="block w-full rounded text-left hover:bg-muted"
                >
                <span className="flex items-center gap-2">
                  <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-online" />
                  <span className="min-w-0 truncate font-medium">{name(from.name)} ↔ {name(to.name)}</span>
                </span>
                <span className="block text-online">{outage.recoveryExact ? "Normalizado em" : "Normalização detectada em"} {when(outage.recoveredAt ?? outage.startedAt)}</span>
                </button>
                {!outage.ports.length && !outage.host && (
                  <span className="mt-1 block text-muted-foreground">Nenhuma leitura de potência óptica foi encontrada no Zabbix para a porta monitorada deste trecho.</span>
                )}
                {ports.map((port) => {
                  const currentMode = "current" in port;
                  const after = currentMode ? port.current ?? null : port.after;
                  const delta = repairDelta(port.before, after);
                  const historyUrl = zabbixRxHistoryUrl(data?.zabbixUrl, port.rxItemId);
                  const portName = `${port.host}${port.host && port.port ? " · " : ""}${port.port || "Potência óptica"}`;
                  return (
                    <span key={port.rxItemId || `${port.host}:${port.port}`} className="mt-2 block rounded border border-border/60 p-1.5">
                      {historyUrl ? (
                        <a href={historyUrl} target="_blank" rel="noopener noreferrer"
                          aria-label={`Ver Rx no Zabbix: ${portName} (nova aba)`}
                          className="block rounded break-words font-medium text-primary underline-offset-2 hover:underline"
                          title={port.port}>
                          <span className="block">{portName}</span>
                          <span className="mt-1 flex items-center gap-1">Ver Rx no Zabbix <ExternalLink className="h-3 w-3" aria-hidden="true" /></span>
                        </a>
                      ) : <span className="block break-words font-medium" title={port.port}>{portName}</span>}
                      <span className="mt-1 grid grid-cols-2 gap-2">
                        <span>{port.beforeIsMaximum ? "Máximo antes · 48 horas" : "Antes da falha"}<br /><strong className="font-mono">{port.before ? rx(port.before.rx) : "Sem histórico"}</strong></span>
                        <span>{currentMode ? "Último atual" : "Depois do reparo"}<br /><strong className="font-mono">{after ? rx(after.rx) : "Sem leitura atual"}</strong></span>
                      </span>
                      {currentMode && after && <span className="mt-1 block text-muted-foreground">Leitura atual em {when(after.clock)}{after.rx <= -40 ? " · Sem luz" : ""}</span>}
                      {delta !== null && (
                        <span className={`mt-1 block font-medium ${delta >= 0 ? "text-online" : "text-standby"}`}>
                          {delta === 0 ? "Manteve igual" : delta > 0 ? "Melhorou" : "Piorou"} {Math.abs(delta).toFixed(2).replace(".", ",")} dB
                        </span>
                      )}
                      {port.threshold !== null && <span className="block text-muted-foreground">Limite {rx(port.threshold)}</span>}
                    </span>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
