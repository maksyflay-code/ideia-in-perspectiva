import { Link, ClientOnly, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { logout } from "@/lib/network.functions";
import { lazy, Suspense, useMemo, useState } from "react";
import { attenuationQuery, networkQuery, outagesQuery, zabbixQuery } from "@/lib/network.queries";
import { ATTENUATION_MARGIN_DB, combineStatus, sortLowPorts } from "@/lib/attenuation";
import { pathDistance } from "@/lib/network.types";
import { dwdmSiteSwitches, filterNetwork, type MapKind } from "@/lib/map-layout";
import { padtecAttenuation } from "@/lib/padtec-attenuation";
import Brand from "@/components/Brand";
import OutagesPanel from "@/components/OutagesPanel";
import OscWarningsPanel from "@/components/OscWarningsPanel";
import AttenuationFinder from "@/components/AttenuationFinder";
import { Button } from "@/components/ui/button";

const NetworkMap = lazy(() => import("@/components/NetworkMap"));

export default function MapPage({ kind }: { kind: MapKind }) {
  const { data: all } = useSuspenseQuery(networkQuery);
  const net = useMemo(() => filterNetwork(all, kind), [all, kind]);
  const [channelId, setChannelId] = useState<number | null>(null);
  const { data: zbxRaw } = useQuery(zabbixQuery);
  const { data: outages } = useQuery(outagesQuery);
  // Switch map: port Rx near/below its own threshold colors the line (a down port still wins).
  const { data: att } = useQuery({ ...attenuationQuery, enabled: kind === "sw" });
  const zbx = kind === "sw" && zbxRaw?.enabled && att ? { ...zbxRaw, byLink: Object.fromEntries(net.links.map((l) => [String(l.id), combineStatus(zbxRaw.byLink?.[String(l.id)], att.byLink[String(l.id)])]).filter((e) => e[1])) } : zbxRaw;
  const low = kind === "sw" && att ? sortLowPorts(att.low).filter((x) => net.links.some((l) => l.id === x.linkId)) : [];
  const [focus, setFocus] = useState<{ lng: number; lat: number; key: number } | null>(null);
  // Attenuation finder: while active, the next two clicked markers become origin and destination.
  const [picking, setPicking] = useState(false);
  const [picks, setPicks] = useState<number[][]>([]);
  const pickPop = picking ? (ids: number[]) => setPicks((prev) => (prev.length === 1 ? [prev[0] ?? [], ids] : [ids])) : undefined;
  // Switches at a DWDM site get a highlight ring, so attenuation hunts start where the DWDM passes.
  const dwdmSites = kind === "sw" ? dwdmSiteSwitches(all.pops).map((p) => p.id) : [];
  const zc = { ok: 0, warn: 0, down: 0, unknown: 0 };
  if (zbx?.enabled) for (const p of net.pops) zc[zbx.byName[p.name]?.state ?? "unknown"]++;
  const ch = net.channels.find((c) => c.id === channelId);
  const [hidden, setHidden] = useState(false);
  const qc = useQueryClient();
  const navigate = useNavigate();
  async function sair() {
    await logout();
    qc.clear();
    navigate({ to: "/login", replace: true });
  }
  const padAtt = kind === "dwdm" && zbx?.enabled ? padtecAttenuation(zbx.byName).filter((x) => net.pops.some((p) => p.name === x.pop)) : [];
  const name = (id: number) => net.pops.find((p) => p.id === id)?.name ?? "?";

  return (
    <div className="flex h-screen flex-col md:flex-row">
      {!hidden && <aside className="flex w-full flex-col border-b bg-card md:w-80 md:border-b-0 md:border-r">
        <header className="flex flex-wrap items-center justify-between gap-2 bg-primary px-4 py-3 text-primary-foreground">
          <div>
            <Brand compact />
            <h1 className="mt-2 text-xs font-semibold">{kind === "sw" ? "Rede IVI Telecom" : "DWDM IVI Telecom"}</h1>
            <p className="text-xs text-primary-foreground/75">
              {net.pops.length} POPs · {net.links.length} ligações
            </p>
          </div>
          <div className="flex items-center gap-1">
            <Button asChild variant="ghost" size="sm" className="px-2 text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground"><Link to="/admin">Admin</Link></Button>
            <Button onClick={sair} variant="ghost" size="sm" className="px-2 text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground">Sair</Button>
            <Button variant="ghost" size="icon" onClick={() => setHidden(true)} aria-label="Ocultar barra lateral" title="Ocultar barra lateral" className="h-7 w-7 text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground">
              <PanelLeftClose className="h-4 w-4" />
            </Button>
          </div>
        </header>
        <nav aria-label="Mapas" className="grid grid-cols-2 gap-1 border-b p-2 text-xs">
          <Link to="/" className={`rounded-md px-3 py-2 text-center ${kind === "sw" ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-muted"}`}>Switches</Link>
          <Link to="/dwdm" className={`rounded-md px-3 py-2 text-center ${kind === "dwdm" ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-muted"}`}>DWDM Padtec / ECI / Parks</Link>
          <Link to="/resumo-grafana" className="col-span-2 rounded-md px-3 py-2 text-center text-muted-foreground hover:bg-muted">Resumo Grafana</Link>
          <Link to="/reparos" className="col-span-2 rounded-md px-3 py-2 text-center text-muted-foreground hover:bg-muted">Últimos reparos · Switches</Link>
        </nav>
        {zbx?.enabled && (
          <div className="border-b px-4 py-2 text-xs">
            {zbx.error ? (
              <p className="text-destructive">Zabbix indisponível: {zbx.error}</p>
            ) : (
              <p className="flex flex-wrap gap-3 text-muted-foreground">
                <span><span className={`mr-1 inline-block h-2 w-2 rounded-full bg-online`} />{zc.ok} ok</span>
                <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-standby" />{zc.warn} alerta</span>
                <span><span className={`mr-1 inline-block h-2 w-2 rounded-full bg-destructive`} />{zc.down} crítico</span>
                <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-muted-foreground" />{zc.unknown} sem host</span>
              </p>
            )}
          </div>
        )}
        <div className="flex-1 overflow-auto p-3">
          <OutagesPanel data={outages} network={net} {...(zbx?.repairByLink ? { repairByLink: zbx.repairByLink } : {})} {...(kind === "sw" ? { recoveredLimit: 5 } : {})} onFocus={(lng, lat) => setFocus({ lng, lat, key: Date.now() })} />
          {kind === "dwdm" && zbx?.enabled && !zbx.error && <OscWarningsPanel warnings={zbx.oscWarnings} network={net} onFocus={(lng, lat) => setFocus({ lng, lat, key: Date.now() })} />}
          {kind === "sw" && <div aria-label="Rota DWDM" className="mb-3 flex flex-wrap gap-3 border-b pb-3 text-xs text-muted-foreground">
            <span className="flex items-center gap-2"><span className="inline-block h-3 w-3 rounded-full border-[3px] border-dwdm-route bg-online" /> Switch por onde passa o DWDM ({dwdmSites.length})</span>
            <span className="flex items-center gap-1"><span className="h-1 w-5 bg-attenuated" /> Sinal atenuado (abaixo ou até {ATTENUATION_MARGIN_DB} dB do limite)</span>
            <span className="flex items-center gap-1"><span className="h-1 w-5 bg-destructive" /> Porta caída (falta de sinal)</span>
          </div>}
          {kind === "sw" && att && (
            <section aria-label="Portas com sinal alto" className="mb-3 border-b pb-3">
              <p className="mb-2 px-1 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Portas com sinal alto ({low.length})</p>
              {att.error && <p className="px-1 text-xs text-destructive">{att.error}</p>}
              {!att.error && !low.length && <p className="px-1 text-xs text-muted-foreground">Nenhuma porta perto do limite.</p>}
              {low.map((x) => {
                const l = net.links.find((k) => k.id === x.linkId)!;
                const a = net.pops.find((p) => p.id === l.from_pop), b = net.pops.find((p) => p.id === l.to_pop);
                const onDwdm = dwdmSites.includes(l.from_pop) || dwdmSites.includes(l.to_pop);
                return (
                  <button key={`${x.linkId}:${x.host}:${x.port}`} onClick={() => a && b && setFocus({ lng: (a.lng + b.lng) / 2, lat: (a.lat + b.lat) / 2, key: Date.now() })}
                    className="mb-1 w-full rounded-md border px-2 py-1.5 text-left text-xs hover:bg-muted">
                    <span className="flex items-center gap-2">
                      <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${x.state === "down" ? "bg-destructive" : "bg-attenuated"}`} />
                      <span className="min-w-0 truncate font-medium">{a?.name.replace(/^sw-/, "")} ↔ {b?.name.replace(/^sw-/, "")}</span>
                      {onDwdm && <span className="ml-auto shrink-0 rounded border border-dwdm-route px-1 text-[10px] text-dwdm-route">DWDM</span>}
                    </span>
                    <span className="block truncate text-muted-foreground">{x.host} · {x.port}</span>
                    <span className="block font-mono">Rx {x.rx.toFixed(1)} · limite {x.threshold.toFixed(1)} · folga {(x.rx - x.threshold).toFixed(1)} dB</span>
                  </button>
                );
              })}
            </section>
          )}
          {kind === "dwdm" && <div aria-label="Estado das ligações" className="mb-3 flex flex-wrap gap-3 border-b pb-3 text-xs text-muted-foreground">
            <span className="flex items-center gap-1"><span className="h-1 w-5 bg-destructive" /> Falha confirmada</span>
            <span className="flex items-center gap-1"><span className="h-1 w-5 bg-standby" /> Alarme nas duas pontas</span>
          </div>}
          {kind === "dwdm" && zbx?.enabled && !zbx.error && (
            <section aria-label="Atenuação DWDM" className="mb-3 border-b pb-3">
              <p className="mb-2 px-1 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Atenuação DWDM ({padAtt.length})</p>
              {!padAtt.length && <p className="px-1 text-xs text-muted-foreground">Nenhum alarme de margem óptica ativo.</p>}
              {padAtt.map((x, i) => {
                const p = net.pops.find((k) => k.name === x.pop);
                return (
                  <button key={x.pop + i} onClick={() => p && setFocus({ lng: p.lng, lat: p.lat, key: Date.now() })}
                    className="mb-1 w-full rounded-md border px-2 py-1.5 text-left text-xs hover:bg-muted">
                    <span className="flex items-center gap-2">
                      <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${x.severity >= 4 ? "bg-destructive" : "bg-standby"}`} />
                      <span className="shrink-0 rounded bg-muted px-1 text-[10px]">{x.brand}</span>
                      <span className="min-w-0 truncate font-medium">{x.site}{x.peer && ` → ${x.peer}`}</span>
                      {x.channel && <span className="ml-auto shrink-0 rounded border px-1 font-mono text-[10px]">{x.channel}</span>}
                    </span>
                    {x.route && <span className={`block font-medium ${x.route === "trabalho" ? "text-destructive" : "text-standby"}`}>Rota de {x.route}</span>}
                    <span className="block truncate text-muted-foreground" title={x.text}>{x.equipment ? `${x.equipment} · ` : ""}{x.text}</span>
                  </button>
                );
              })}
            </section>
          )}
          <AttenuationFinder network={net} picks={picks} active={picking} zabbixUrl={outages?.zabbixUrl}
            onToggle={() => { setPicking((v) => !v); if (!picking) setPicks([]); }}
            onFocus={(lng, lat) => setFocus({ lng, lat, key: Date.now() })} />
          <p className="mb-2 px-1 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Canais</p>
          <button
            onClick={() => setChannelId(null)}
            className={`mb-1 w-full rounded-md px-3 py-2 text-left text-sm ${channelId === null ? "bg-accent text-accent-foreground" : "hover:bg-muted"}`}
          >
            Toda a rede
          </button>
          {net.channels.map((c) => (
            <button
              key={c.id}
              onClick={() => setChannelId(c.id)}
              className={`mb-1 w-full rounded-md px-3 py-2 text-left font-mono text-sm ${channelId === c.id ? "bg-accent text-accent-foreground" : "hover:bg-muted"}`}
            >
              {c.name}
              {c.confirmed === false && <span className="block font-sans text-[11px] text-standby">caminho a confirmar</span>}
            </button>
          ))}
          {ch && (
            <div className="mt-4 space-y-3 rounded-md border p-3 text-sm">
              <div>
                <p className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="inline-block h-1 w-5 rounded bg-signal" /> Principal ·{" "}
                  {pathDistance(ch.primary_path, net.links)} km
                </p>
                <p className="font-mono text-xs">{ch.primary_path.map(name).join(" → ")}</p>
              </div>
              {ch.secondary_path.length > 1 && (
                <div>
                  <p className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span className="inline-block h-1 w-5 rounded border-t-2 border-dashed border-standby" /> Reserva ·{" "}
                    {pathDistance(ch.secondary_path, net.links)} km
                  </p>
                  <p className="font-mono text-xs">{ch.secondary_path.map(name).join(" → ")}</p>
                </div>
              )}
            </div>
          )}
        </div>
      </aside>}
      <main className="relative min-h-[60vh] flex-1">
        {hidden && (
          <button onClick={() => setHidden(false)} aria-label="Mostrar barra lateral" title="Mostrar barra lateral" className="absolute left-3 top-3 z-10 rounded-md border bg-card p-2 text-foreground shadow hover:bg-muted">
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        )}
        <ClientOnly fallback={<div className="h-full w-full bg-muted" />}>
          <Suspense fallback={<div className="h-full w-full bg-muted" />}>
            <NetworkMap key={kind} kind={kind} network={net} channelId={channelId} zabbix={zbx} dwdmSites={dwdmSites} focus={focus} onPickPop={pickPop} />
          </Suspense>
        </ClientOnly>
      </main>
    </div>
  );
}
