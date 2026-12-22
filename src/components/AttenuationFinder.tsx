import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Crosshair } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { findHops, hopDrop, worstHop } from "@/lib/attenuation-path";
import { grafanaPeriod, grafanaPeriods } from "@/lib/grafana-summary";
import { getSpanAttenuation } from "@/lib/span-attenuation.functions";
import { zabbixRxHistoryUrl } from "@/lib/zabbix-history";
import type { Network } from "@/lib/network.types";

const db = (v: number) => v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const short = (name: string) => name.replace(/^sw-/, "");

/** Pick two points on the map and compare, hop by hop, each port's current Rx with its own maximum in the period. */
export default function AttenuationFinder({ network, picks, active, onToggle, onFocus, zabbixUrl }: {
  network: Pick<Network, "pops" | "links">;
  picks: number[][];
  active: boolean;
  onToggle: () => void;
  onFocus: (lng: number, lat: number) => void;
  zabbixUrl?: string | undefined;
}) {
  const [minutes, setMinutes] = useState<number>(2880);
  const period = grafanaPeriod(minutes);
  const read = useServerFn(getSpanAttenuation);
  const pop = (id: number) => network.pops.find((p) => p.id === id);
  const label = (ids: number[] | undefined) => ids?.map((id) => short(pop(id)?.name ?? "")).filter(Boolean).join(" / ") ?? "";
  const from = picks[0], to = picks[1];
  const hops = useMemo(() => (from && to ? findHops(network.links, from, to) : null), [network.links, from, to]);
  const linkIds = useMemo(() => (hops ?? []).flatMap((h) => h.linkIds), [hops]);
  const { data, isFetching, isError } = useQuery({
    queryKey: ["span-attenuation", linkIds, period.minutes],
    queryFn: () => read({ data: { linkIds, minutes: period.minutes } }),
    enabled: linkIds.length > 0 && linkIds.length <= 80,
    refetchInterval: 60000,
  });
  const worst = hops && data ? worstHop(hops, data.spans) : -1;
  return (
    <section aria-label="Localizar atenuação" className="mb-3 border-b pb-3 text-xs">
      <p className="mb-2 px-1 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Localizar atenuação</p>
      <Button size="sm" variant={active ? "default" : "outline"} className="w-full" aria-pressed={active} onClick={onToggle}>
        <Crosshair className="mr-2 h-4 w-4" />{active ? "Cancelar escolha" : "Escolher dois pontos no mapa"}
      </Button>
      {active && <p className="mt-2 px-1 text-muted-foreground">{!from ? "Clique no ponto de origem no mapa." : !to ? "Agora clique no ponto de destino." : "Clique em outro ponto para começar um novo caminho."}</p>}
      {from && <p className="mt-2 px-1"><span className="text-muted-foreground">Origem:</span> {label(from)}{to && <><br /><span className="text-muted-foreground">Destino:</span> {label(to)}</>}</p>}
      {from && to && (
        <div className="mt-2 space-y-2">
          <Select value={String(period.minutes)} onValueChange={(v) => setMinutes(Number(v))}>
            <SelectTrigger aria-label="Período da comparação" className="h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>{grafanaPeriods.map((p) => <SelectItem key={p.minutes} value={String(p.minutes)}>{p.label}</SelectItem>)}</SelectContent>
          </Select>
          {!hops && <p className="px-1 text-muted-foreground">Não há ligações cadastradas entre esses dois pontos neste mapa.</p>}
          {hops && linkIds.length > 80 && <p className="px-1 text-muted-foreground">Caminho longo demais; escolha pontos mais próximos.</p>}
          {hops && isFetching && !data && <p className="px-1 text-muted-foreground">Consultando o Rx de cada trecho…</p>}
          {isError && <p role="alert" className="px-1 text-destructive">Não foi possível consultar os trechos.</p>}
          {data?.error && <p role="alert" className="px-1 text-standby">{data.error}</p>}
          {hops && data && <>
            <p className="px-1 text-muted-foreground">Caminho pelo menor número de trechos cadastrados (pode não ser a rota real da fibra). Rx atual contra o máximo de {period.label}, por porta, sem média.{worst < 0 && " Nenhum trecho com queda medida."}</p>
            <ol className="space-y-1">{hops.map((hop, index) => {
              const a = pop(hop.from), b = pop(hop.to);
              const ports = data.spans.filter((s) => hop.linkIds.includes(s.linkId)).flatMap((s) => s.ports);
              const drop = hopDrop(hop, data.spans);
              return (
                <li key={`${hop.from}-${hop.to}`} className={`rounded-md border p-2 ${index === worst ? "border-attenuated bg-attenuated/10" : ""}`}>
                  <button type="button" className="w-full text-left hover:underline" onClick={() => a && b && onFocus((a.lng + b.lng) / 2, (a.lat + b.lat) / 2)}>
                    <span className="flex items-center justify-between gap-2"><span className="min-w-0 truncate font-medium">{index + 1}. {short(a?.name ?? "")} ↔ {short(b?.name ?? "")}</span>
                      <span className="shrink-0 font-mono">{drop === null ? "sem leitura" : drop === 0 ? "sem queda" : `−${db(drop)} dB`}</span></span>
                    {index === worst && <span className="block font-semibold text-attenuated">Maior queda do caminho</span>}
                  </button>
                  {!ports.length && <p className="mt-1 text-muted-foreground">Sem leitura de Rx neste trecho.</p>}
                  {ports.map((p) => {
                    const url = zabbixRxHistoryUrl(zabbixUrl, p.rxItemId);
                    return (
                      <div key={p.rxItemId} className="mt-1 border-t pt-1">
                        <p className="truncate text-muted-foreground" title={`${p.host} · ${p.port}`}>{p.host} · {p.port}</p>
                        <p className="font-mono">máx {p.maximum ? db(p.maximum.rx) : "—"} → atual {p.current !== null ? db(p.current) : p.state === "no-light" ? "sem luz" : "sem leitura"}{p.drop !== null && p.drop > 0 ? ` · −${db(p.drop)} dB` : ""}</p>
                        {url && <a href={url} target="_blank" rel="noopener noreferrer" className="text-brand-light underline" aria-label={`Ver Rx no Zabbix: ${p.host} ${p.port}`}>Ver Rx no Zabbix</a>}
                      </div>
                    );
                  })}
                </li>
              );
            })}</ol>
          </>}
        </div>
      )}
    </section>
  );
}
