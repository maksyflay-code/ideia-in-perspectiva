import { createFileRoute, Link, redirect, type ErrorComponentProps } from "@tanstack/react-router";
import { Fragment } from "react";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Activity, RefreshCw, Radio, Clock3, TrendingDown, TrendingUp } from "lucide-react";
import GrafanaHistoryChart from "@/components/GrafanaHistoryChart";
import Brand from "@/components/Brand";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { changedSignals, grafanaPeriod, grafanaPeriods } from "@/lib/grafana-summary";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { meQuery } from "@/lib/network.queries";
import { grafanaSummaryQuery, grafanaHistoryQuery } from "@/lib/grafana.queries";

export const Route = createFileRoute("/resumo-grafana")({
  validateSearch: (s: Record<string, unknown>): { q?: string; family?: string; state?: string; port?: string; minutes?: number } => ({
    ...(typeof s["q"] === "string" ? { q: s["q"] } : {}),
    ...(typeof s["family"] === "string" ? { family: s["family"] } : {}),
    ...(typeof s["state"] === "string" ? { state: s["state"] } : {}),
    ...(typeof s["minutes"] === "number" ? { minutes: s["minutes"] } : {}),
    ...(typeof s["port"] === "string" ? { port: s["port"] } : {}),
  }),
  head: () => ({ meta: [
    { title: "Resumo Grafana · IVI Telecom" },
    { name: "description", content: "Resumo das potências ópticas Padtec e ECI, com leituras por porta e histórico com período selecionável." },
    { property: "og:title", content: "Resumo Grafana · IVI Telecom" },
    { property: "og:description", content: "Potência de entrada e histórico por porta dos painéis DWDM." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }),
  beforeLoad: async ({ context }) => { if (!(await context.queryClient.fetchQuery(meQuery)).viewer) throw redirect({ to: "/login" }); },
  loaderDeps: ({ search }) => ({ minutes: grafanaPeriod(search.minutes).minutes }),
  loader: ({ context, deps }) => context.queryClient.ensureQueryData(grafanaSummaryQuery(deps.minutes)),
  pendingComponent: () => <p className="p-8 text-muted-foreground">Consultando as potências ópticas…</p>,
  errorComponent: ({ reset }: ErrorComponentProps) => <div className="p-8"><p>Não foi possível abrir o resumo.</p><Button onClick={reset}>Tentar novamente</Button></div>,
  notFoundComponent: () => <p className="p-8">Resumo não encontrado.</p>,
  component: SummaryPage,
});
const labels = { reading: "Com leitura", "no-light": "Sem luz", unavailable: "Indisponível" };
const comparisonLabels = { improved: "Melhorou", worsened: "Piorou", unchanged: "Manteve igual", unavailable: "Sem comparação" };
const comparisonColors = { improved: "text-online", worsened: "text-standby", unchanged: "text-muted-foreground", unavailable: "text-muted-foreground" };
const colors = { reading: "text-online", "no-light": "text-destructive", unavailable: "text-muted-foreground" };
const number = (v: number) => v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const time = (v: number) => new Date(v * 1000).toLocaleString("pt-BR");

function SummaryPage() {
  const search = Route.useSearch(), navigate = Route.useNavigate();
  const period = grafanaPeriod(search.minutes);
  const { data, isFetching, refetch } = useSuspenseQuery(grafanaSummaryQuery(period.minutes));
  const selected = data.rows.find((r) => r.id === search.port);
  const history = useQuery(grafanaHistoryQuery(selected?.id ?? "", period.minutes));
  const update = (values: Partial<typeof search>) => navigate({ search: (prev) => ({ ...prev, ...values }), replace: true, resetScroll: false });
  const q = (search.q ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  const rows = data.rows.filter((r) => (!search.family || r.family === search.family) && (!search.state || r.state === search.state) && `${r.item} ${r.host} ${r.title}`.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().includes(q));
  const changed = changedSignals(data.rows);
  const counts = { reading: 0, "no-light": 0, unavailable: 0 };
  for (const r of data.rows) counts[r.state]++;
  const historyPanel = selected ? <section aria-label="Histórico da porta" className="rounded-xl border bg-card p-5 lg:col-span-2"><div className="flex items-start justify-between gap-3"><div><h2 className="font-semibold">Histórico · {period.label}</h2><p className="mt-1 text-sm text-muted-foreground">{selected.item}</p><p className="text-xs text-muted-foreground">{selected.host} · potência de entrada em dBm · não é a comparação antes/depois de um reparo</p></div><Button variant="ghost" onClick={() => { void update({ port: "" }); }}>Fechar histórico</Button></div>
        {history.isFetching && <p className="py-8 text-muted-foreground">Consultando histórico…</p>}
        {history.isError && <p role="alert" className="py-4 text-destructive">Não foi possível carregar o histórico.</p>}
        {history.data?.error && <p role="alert" className="py-4 text-destructive">{history.data.error}</p>}
        {history.data && !history.data.error && (history.data.points.length ? <><p className="mt-3 text-xs text-muted-foreground">{history.data.points.length} amostras reais · {time(history.data.points[0]!.clock)} a {time(history.data.points[history.data.points.length - 1]!.clock)}</p>{history.data.partial && <p className="mt-2 text-standby">Histórico parcial: foram recebidas as 2.000 amostras mais recentes da janela.</p>}<GrafanaHistoryChart history={history.data} item={selected.item} /></> : <p className="py-8 text-muted-foreground">Sem histórico disponível no período de {period.label}.</p>)}
      </section> : null;
  return <div className="min-h-screen bg-background text-foreground">
    <header className="border-b bg-primary px-5 py-4 text-primary-foreground"><div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4"><Brand compact /><nav aria-label="Navegação" className="flex flex-wrap gap-2 text-sm"><Button asChild variant="ghost"><Link to="/">Switches</Link></Button><Button asChild variant="ghost"><Link to="/dwdm">DWDM</Link></Button><Button asChild variant="secondary"><Link to="/resumo-grafana">Resumo Grafana</Link></Button><Button asChild variant="ghost"><Link to="/reparos">Últimos reparos</Link></Button><Button asChild variant="ghost"><Link to="/admin">Admin</Link></Button></nav></div></header>
    <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-4"><div><p className="mb-2 flex items-center gap-2 text-sm text-brand-light"><Activity size={18} /> POTÊNCIA DE ENTRADA · DWDM</p><h1 className="text-3xl font-bold">Resumo Grafana</h1><p className="mt-2 max-w-3xl text-sm text-muted-foreground">Os mesmos itens dos painéis Padtec e ECI, lidos diretamente do Zabbix. Cada porta mantém sua própria leitura; Tx não entra neste resumo.</p></div><Button variant="outline" disabled={isFetching} onClick={() => { void refetch(); if (selected) void history.refetch(); }}><RefreshCw className={isFetching ? "animate-spin" : ""} size={16} />{isFetching ? "Consultando…" : "Atualizar leituras"}</Button></div>
      <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-card p-4"><label htmlFor="grafana-period" className="text-sm font-medium">Período da comparação e do histórico</label><Select value={String(period.minutes)} onValueChange={(value) => { void update({ minutes: Number(value) }); }}><SelectTrigger id="grafana-period" aria-label="Período da comparação e do histórico" className="w-48"><SelectValue /></SelectTrigger><SelectContent>{grafanaPeriods.map((p) => <SelectItem key={p.minutes} value={String(p.minutes)}>{p.label}</SelectItem>)}</SelectContent></Select><p className="text-xs text-muted-foreground">Aplica a todas as portas deste resumo. Não altera a coleta do Zabbix nem os reparos.</p></div>
      {data.error ? <div role="alert" className="rounded-lg border border-destructive p-4 text-destructive">{data.error}</div> : <p className="flex items-center gap-2 text-xs text-muted-foreground"><Clock3 size={14} /> Consulta: {time(data.updatedAt)} · atualização a cada minuto</p>}
      <div className="grid gap-3 sm:grid-cols-3">{(["reading", "no-light", "unavailable"] as const).map((state) => <button key={state} onClick={() => { void update({ state: search.state === state ? "" : state }); }} aria-pressed={search.state === state} className={`rounded-xl border bg-card p-5 text-left ${search.state === state ? "ring-2 ring-ring" : ""}`}><span className="text-sm text-muted-foreground">{labels[state]}</span><p className={`mt-2 text-3xl font-bold ${colors[state]}`}>{data.error ? "—" : counts[state]}</p></button>)}</div>
      <div className="rounded-lg border bg-card p-4 text-xs leading-relaxed text-muted-foreground">“Sem luz” indica potência ≤ −40 dBm, não confirma rompimento: pode ser uma porta desligada. Dados antigos, zero, itens não suportados ou ausentes aparecem como indisponíveis. Comparação · {period.label}: primeira leitura válida disponível na janela versus leitura atual, sem média. Mais negativo é pior: −20 dBm é pior que −17 dBm. “Manteve igual” considera a precisão de 0,01 dBm. Sem duas leituras válidas, não há comparação. Nenhum limite de atenuação foi inventado. Sobral TM800G não consta nos painéis exportados.</div>
      <div className="flex flex-wrap gap-3"><Input className="sm:max-w-md" aria-label="Buscar equipamento ou porta" placeholder="Buscar cidade, equipamento ou porta…" value={search.q ?? ""} onChange={(e) => { void update({ q: e.target.value }); }} /><div className="flex gap-2" aria-label="Fabricante">{["", "Padtec", "ECI"].map((family) => <Button key={family} variant={(search.family ?? "") === family ? "default" : "outline"} onClick={() => { void update({ family }); }}>{family || "Todos"}</Button>)}</div>{search.state && <Button variant="ghost" onClick={() => { void update({ state: "" }); }}>Limpar filtro de leitura</Button>}</div>
      <section className="space-y-3" aria-label="Leituras ópticas"><div className="flex items-center gap-2"><Radio size={18} /><h2 className="font-semibold">Portas e rotas ópticas</h2><span className="text-sm text-muted-foreground">({rows.length})</span></div>{!rows.length && !data.error && <p className="rounded-lg border bg-card p-8 text-center text-muted-foreground">Nenhuma porta corresponde aos filtros.</p>}<div className="grid gap-3 lg:grid-cols-2">{rows.map((r) => <Fragment key={r.id}><article className="rounded-xl border bg-card p-4"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="text-xs font-medium text-brand-light">{r.family} · {r.host}</p>{r.family === "ECI" && <h3 className="mt-1 text-sm font-semibold">{r.title}</h3>}<p className="mt-2 break-words text-sm">{r.item}</p></div><span className={`shrink-0 text-xs font-semibold ${colors[r.state]}`}>{labels[r.state]}</span></div><div className="mt-4 flex flex-wrap items-end justify-between gap-3"><div><p className={`font-mono text-2xl font-bold ${colors[r.state]}`}>{r.value === null ? "—" : number(r.value)}{r.value !== null && <span className="ml-1 text-xs font-normal text-muted-foreground">dBm</span>}</p><p className="mt-1 text-xs text-muted-foreground">{r.clock ? `Coleta: ${time(r.clock)}` : "Sem coleta válida"}</p></div><Button variant="outline" size="sm" disabled={!r.itemid} onClick={() => { void update({ port: r.id }); }}>Ver histórico</Button></div><div className="mt-4 border-t pt-3"><p className={`text-sm font-semibold ${comparisonColors[r.comparison?.state ?? "unavailable"]}`}>{period.label} · {comparisonLabels[r.comparison?.state ?? "unavailable"]}{r.comparison?.delta !== null && r.comparison?.delta !== undefined && r.comparison.state !== "unchanged" ? ` ${number(Math.abs(r.comparison.delta))} dB` : ""}</p>{r.comparison?.baseline ? <p className="mt-1 text-xs text-muted-foreground">Referência: {number(r.comparison.baseline.value)} dBm · {time(r.comparison.baseline.clock)}<br />Atual: {r.value === null ? "—" : number(r.value)} dBm · {r.clock ? time(r.clock) : "Sem coleta"}</p> : <p className="mt-1 text-xs text-muted-foreground">Sem duas leituras válidas de potência de entrada no período de {period.label}.</p>}</div></article>{selected?.id === r.id && historyPanel}</Fragment>)}</div></section>
      {selected && !rows.some((r) => r.id === selected.id) && historyPanel}
      <section aria-label="Sinais com alteração" className="space-y-4 rounded-xl border bg-card p-5">
        <div><h2 className="font-semibold">Sinais com alteração · {period.label}</h2><p className="mt-1 text-xs text-muted-foreground">Todas as portas que mudaram no período, da maior para a menor diferença. Clique para abrir o histórico.</p></div>
        {!changed.worsened.length && !changed.improved.length && <p className="text-sm text-muted-foreground">Nenhuma porta mudou de sinal no período.</p>}
        {([["worsened", "Pioraram", TrendingDown, "border-standby bg-standby/10 text-standby"], ["improved", "Melhoraram", TrendingUp, "border-border text-online"]] as const).map(([state, title, Icon, tone]) => changed[state].length > 0 && <div key={state}>
          <h3 className={`mb-2 flex items-center gap-2 text-sm font-semibold ${state === "worsened" ? "text-standby" : "text-online"}`}><Icon size={16} /> {title} ({changed[state].length})</h3>
          <ul className="grid gap-2 lg:grid-cols-2">{changed[state].map((r) => <li key={r.id}><button type="button" onClick={() => { void update({ port: r.id }); }} className={`w-full rounded-lg border p-3 text-left hover:bg-muted ${tone}`}>
            <span className="flex items-start justify-between gap-3"><span className="min-w-0 text-foreground"><span className="block text-xs text-muted-foreground">{r.family} · {r.host}</span><span className="block break-words text-sm">{r.item}</span></span><span className="shrink-0 font-mono text-sm font-bold">{state === "worsened" ? "−" : "+"}{number(Math.abs(r.comparison.delta ?? 0))} dB</span></span>
            <span className="mt-1 block font-mono text-xs text-muted-foreground">{r.comparison.baseline ? number(r.comparison.baseline.value) : "—"} → {r.value === null ? "—" : number(r.value)} dBm</span>
          </button></li>)}</ul>
        </div>)}
      </section>
    </main>
  </div>;
}
