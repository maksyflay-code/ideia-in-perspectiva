import { createFileRoute, Link, redirect, type ErrorComponentProps } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import Brand from "@/components/Brand";
import OutagesPanel from "@/components/OutagesPanel";
import { Button } from "@/components/ui/button";
import { filterNetwork } from "@/lib/map-layout";
import { meQuery, networkQuery, outagesQuery } from "@/lib/network.queries";

export const Route = createFileRoute("/reparos")({
  head: () => ({ meta: [
    { title: "Últimos reparos · Switches IVI Telecom" },
    { name: "description", content: "Reparos recentes dos switches, comparando máximo Rx antes da falha e último Rx atual por porta." },
    { property: "og:title", content: "Últimos reparos · Switches IVI Telecom" },
    { property: "og:description", content: "Consulta organizada dos reparos recentes e das leituras Rx de cada porta." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }),
  beforeLoad: async ({ context }) => { if (!(await context.queryClient.fetchQuery(meQuery)).viewer) throw redirect({ to: "/login" }); },
  loader: async ({ context }) => { await Promise.all([context.queryClient.ensureQueryData(networkQuery), context.queryClient.ensureQueryData(outagesQuery)]); },
  pendingComponent: () => <p className="p-8 text-muted-foreground">Consultando os reparos…</p>,
  errorComponent: ({ reset }: ErrorComponentProps) => <div className="p-8"><p>Não foi possível consultar os reparos.</p><Button onClick={reset}>Tentar novamente</Button></div>,
  notFoundComponent: () => <p className="p-8">Página de reparos não encontrada.</p>,
  component: RepairsPage,
});

function RepairsPage() {
  const { data: all } = useSuspenseQuery(networkQuery);
  const { data, refetch, isFetching } = useSuspenseQuery(outagesQuery);
  const network = useMemo(() => filterNetwork(all, "sw"), [all]);
  const navigate = Route.useNavigate();
  return <div className="min-h-screen bg-background text-foreground">
    <header className="border-b bg-primary px-5 py-4 text-primary-foreground"><div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4"><Brand compact /><nav aria-label="Navegação" className="flex flex-wrap gap-2 text-sm"><Button asChild variant="ghost"><Link to="/">Switches</Link></Button><Button asChild variant="ghost"><Link to="/dwdm">DWDM</Link></Button><Button asChild variant="ghost"><Link to="/resumo-grafana">Resumo Grafana</Link></Button><Button asChild variant="secondary"><Link to="/reparos">Últimos reparos</Link></Button></nav></div></header>
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-4"><div><h1 className="text-3xl font-bold">Últimos reparos · Switches</h1><p className="mt-2 max-w-2xl text-sm text-muted-foreground">Reparos disponíveis na consulta recente, do mais novo ao mais antigo. O mapa mostra apenas cinco; aqui você consulta os demais registros recebidos, com cada porta e ponta separadas.</p><p className="mt-2 text-xs text-muted-foreground">Somente Rx: máximo válido nas 48 horas antes da falha × último atual do Zabbix. A leitura atual acompanha as atualizações; registros antigos ainda não recalculados mostram o antes registrado. Clique em um reparo para abrir o mapa dos switches.</p></div><Button variant="outline" disabled={isFetching} onClick={() => { void refetch(); }}>{isFetching ? "Consultando…" : "Atualizar reparos"}</Button></div>
      <OutagesPanel data={data} network={network} repairsOnly onFocus={() => { void navigate({ to: "/" }); }} />
    </main>
  </div>;
}
