import { useEffect, useRef, useState } from "react";
import { searchPops } from "@/lib/pop-search";
import { coordinateDistanceKm, mapDistanceDescription } from "@/lib/map-distance";
import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import type { Link, Network } from "@/lib/network.types";
import type { ZabbixStatus } from "@/server/zabbix.server";
import { linkVisualState } from "@/lib/link-status";
import { linkRepairNote } from "@/lib/vivo-repair";
import { displayPositions, equipmentType, isDwdmLink, mapLabel } from "@/lib/map-layout";

maplibregl.setWorkerUrl(workerUrl);

function cssVar(name: string) {
  // MapLibre does not parse oklch(); resolve the token to rgb via a 1px canvas.
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const ctx = document.createElement("canvas").getContext("2d");
  if (!raw || !ctx) return "";
  ctx.fillStyle = raw;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

function lineFeatures(path: number[], positions: Map<number, [number, number]>) {
  const coords = path
    .flatMap((id) => { const p = positions.get(id); return p ? [p] : []; });
  return {
    type: "FeatureCollection" as const,
    features:
      coords.length > 1
        ? [{ type: "Feature" as const, properties: {}, geometry: { type: "LineString" as const, coordinates: coords } }]
        : [],
  };
}

/** Saved note plus the responsible party decided by the alarms active right now. */
function repairNote(l: Link, z?: ZabbixStatus) {
  return linkRepairNote(l, z?.repairByLink?.[String(l.id)]);
}
function buildData(net: Network, channelId: number | null, z?: ZabbixStatus, m?: maplibregl.Map, dwdmSites: number[] = []) {
  const positions = displayPositions(net.pops, m, net.pops.every((p) => equipmentType(p.name) === "sw"));
  const byId = new Map(net.pops.map((p) => [p.id, p]));
  // Parallel links between the same pair (e.g. two protected routes) get side offsets so both stay visible.
  const pairKey = (l: Network["links"][number]) => [l.from_pop, l.to_pop].sort((a, b) => a - b).join("-");
  const pairs = new Map<string, number[]>();
  for (const l of net.links) pairs.set(pairKey(l), [...(pairs.get(pairKey(l)) ?? []), l.id]);
  const offsetOf = (l: Network["links"][number]) => {
    const ids = pairs.get(pairKey(l)) ?? [l.id];
    const sign = l.from_pop < l.to_pop ? 1 : -1;
    return ids.length > 1 ? sign * (ids.indexOf(l.id) - (ids.length - 1) / 2) * 7 : 0;
  };
  const links = {
    type: "FeatureCollection" as const,
    features: net.links
      .flatMap((l) => {
        const from = byId.get(l.from_pop);
        const to = byId.get(l.to_pop);
        if (!from || !to) return [];
        const state = linkVisualState(l, z, { from, to });
        return [{
        type: "Feature" as const,
         properties: { id: l.id, km: coordinateDistanceKm(from, to) ?? null, state, dwdm: isDwdmLink(from, to), flowing: state === "up" || state === "unmonitored", offset: offsetOf(l), routeLabel: l.monitor_kind === "olp_power" ? (l.notes?.trim() ?? "") : "", routeLabelOffset: [0, offsetOf(l) / 7] },
        geometry: {
          type: "LineString" as const,
          coordinates: [
            positions.get(from.id) ?? [from.lng, from.lat],
            positions.get(to.id) ?? [to.lng, to.lat],
          ],
        },
        }];
      }),
  };
  const rank: Record<string, number> = { down: 4, warn: 3, unknown: 2, ok: 1, none: 0 };
  const groups = new Map<string, Network["pops"]>();
  for (const p of net.pops) {
    const key = String(positions.get(p.id) ?? [p.lng, p.lat]);
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const pops = {
    type: "FeatureCollection" as const,
    features: [...groups.values()].map((members) => {
      members.sort((a, b) => equipmentType(a.name).localeCompare(equipmentType(b.name)) || a.name.localeCompare(b.name));
      const states = members.map((p) => (z?.enabled ? (z.byName[p.name]?.state ?? "unknown") : "none"));
      const state = states.reduce((w, s) => ((rank[s] ?? 0) > (rank[w] ?? 0) ? s : w), states[0] ?? "none");
      const p = members[0];
      if (!p) throw new Error("Grupo de equipamentos vazio");
      return {
      type: "Feature" as const,
      properties: {
        id: p.id,
        name: p.name,
        city: p.city,
        state,
        dwdm: members.every((x) => equipmentType(x.name) !== "sw"),
        onDwdm: members.some((x) => dwdmSites.includes(x.id)),
        label: members.length > 1 ? `${mapLabel(p.name).split("\n").pop()} (${members.length})` : mapLabel(p.name),
        count: members.length,
        ping: !!z?.enabled && !z.error && members.some((x) => z.byName[x.name]?.pingDown),
        ids: JSON.stringify(members.map((x) => x.id)),
      },
      geometry: { type: "Point" as const, coordinates: positions.get(p.id) ?? [p.lng, p.lat] },
      };
    }),
  };
  const ch = net.channels.find((c) => c.id === channelId);
  return {
    links,
    pops,
    primary: lineFeatures(ch?.primary_path ?? [], positions),
    secondary: lineFeatures(ch?.secondary_path ?? [], positions),
  };
}

export default function NetworkMap({
  network,
  channelId,
  zabbix,
  dwdmSites = [],
  focus,
  onPickPop,
}: {
  network: Network;
  channelId: number | null;
  zabbix?: ZabbixStatus | undefined;
  kind?: "sw" | "dwdm";
  /** Switch POP ids colocated with a DWDM site; they get a highlight ring. */
  dwdmSites?: number[];
  /** Fly here when it changes (e.g. picked from the low-signal list). */
  focus?: { lng: number; lat: number; key: number } | null;
  /** Reports the point IDs of a clicked marker (a merged marker carries several). */
  onPickPop?: ((ids: number[]) => void) | undefined;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef({ network, channelId, zabbix, dwdmSites });
  latest.current = { network, channelId, zabbix, dwdmSites };
  const latestPick = useRef(onPickPop);
  latestPick.current = onPickPop;
  const latestFocus = useRef(focus);
  latestFocus.current = focus;

  useEffect(() => {
    if (focus) map.current?.flyTo({ center: [focus.lng, focus.lat], zoom: 10, duration: 900 });
  }, [focus]);

  useEffect(() => {
    if (!el.current) return;
    let m: maplibregl.Map;
    try {
      m = new maplibregl.Map({
        container: el.current,
        style: "https://tiles.openfreemap.org/styles/dark",
        center: [-40, -13],
        zoom: 5.5,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return;
    }
    m.on("error", (e) => console.error("Mapa:", e.error));
    map.current = m;
    m.addControl(new maplibregl.NavigationControl(), "top-right");
    let frame = 0;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let lastStep = -1;
    const updateBolts = (time: number) => {
      const source = m.getSource("dwdm-bolts") as maplibregl.GeoJSONSource | undefined;
      if (!source) return;
      const current = latest.current;
      const data = buildData(current.network, current.channelId, current.zabbix, m, current.dwdmSites);
      const features = data.links.features.filter((f) => f.properties.dwdm && f.properties.flowing).flatMap((f) => {
        const start = f.geometry.coordinates[0];
        const end = f.geometry.coordinates[1];
        if (!start || !end) return [];
        const a = m.project(start as [number, number]);
        const b = m.project(end as [number, number]);
        const count = Math.max(1, Math.min(8, Math.floor(Math.hypot(b.x - a.x, b.y - a.y) / 110)));
        return Array.from({ length: count }, (_, i) => {
          const t = ((time / 1800) + i / count) % 1;
          const p = m.unproject([a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t]);
          return { type: "Feature" as const, properties: {}, geometry: { type: "Point" as const, coordinates: [p.lng, p.lat] } };
        });
      });
      source.setData({ type: "FeatureCollection", features });
      const pulses = m.getSource("sw-pulses") as maplibregl.GeoJSONSource | undefined;
      pulses?.setData({ type: "FeatureCollection", features: data.links.features.filter((f) => !f.properties.dwdm && f.properties.flowing).flatMap((f) => {
        const start = f.geometry.coordinates[0];
        const end = f.geometry.coordinates[1];
        if (!start || !end) return [];
        const a = m.project(start as [number, number]);
        const b = m.project(end as [number, number]);
        const count = Math.max(1, Math.min(6, Math.floor(Math.hypot(b.x - a.x, b.y - a.y) / 140)));
        return Array.from({ length: count * 2 }, (_, k) => {
          const i = k >> 1; const back = k % 2 === 1;
          const head = ((time / 2400) + i / count + (back ? 0.5 / count : 0)) % 1;
          return Array.from({ length: 5 }, (_, j) => {
            let t = Math.max(0, head - j * 0.012);
            if (back) t = 1 - t;
            const p = m.unproject([a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t]);
            return { type: "Feature" as const, properties: { tail: j, up: f.properties.state === "up" }, geometry: { type: "Point" as const, coordinates: [p.lng, p.lat] } };
          });
        }).flat();
      }) });
    };
    const animate = (time: number) => {
      const step = Math.floor(time / 50) % 40;
      if (m.getLayer("link-flow") && step !== lastStep) {
        const offset = step / 10;
        m.setPaintProperty("link-flow", "line-dasharray", offset <= 3 ? [0, offset, 1, 3 - offset] : [offset - 3, 3, 4 - offset, 0]);
        lastStep = step;
        updateBolts(time);
      }
      if (m.getLayer("ping-alert")) {
        const t = (time % 1200) / 1200;
        m.setPaintProperty("ping-alert", "circle-radius", 9 + t * 16);
        m.setPaintProperty("ping-alert", "circle-opacity", 0.6 * (1 - t));
      }
      frame = requestAnimationFrame(animate);
    };
    const updateMotion = () => {
      cancelAnimationFrame(frame);
      if (motion.matches) {
        if (m.getLayer("link-flow")) m.setPaintProperty("link-flow", "line-dasharray", [1, 3]);
        if (m.getLayer("ping-alert")) { m.setPaintProperty("ping-alert", "circle-radius", 14); m.setPaintProperty("ping-alert", "circle-opacity", 0.5); }
        (m.getSource("dwdm-bolts") as maplibregl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: [] });
        (m.getSource("sw-pulses") as maplibregl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: [] });
      } else frame = requestAnimationFrame(animate);
    };
    motion.addEventListener("change", updateMotion);
    m.on("load", () => {
      const signal = cssVar("--signal");
      const standby = cssVar("--standby");
      const online = cssVar("--online");
      const down = cssVar("--destructive");
      const neutral = cssVar("--map-link");
      const outline = cssVar("--map-outline");
      const fiber = cssVar("--dwdm");
      const flash = cssVar("--dwdm-flash");
      const canvas = document.createElement("canvas");
      canvas.width = 32; canvas.height = 40;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = flash;
        ctx.strokeStyle = fiber;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(19, 2); ctx.lineTo(6, 23); ctx.lineTo(15, 23);
        ctx.lineTo(11, 38); ctx.lineTo(27, 15); ctx.lineTo(18, 15);
        ctx.closePath(); ctx.fill(); ctx.stroke();
        m.addImage("fiber-bolt", ctx.getImageData(0, 0, 32, 40), { pixelRatio: 2 });
      }
      const d = buildData(latest.current.network, latest.current.channelId, latest.current.zabbix, m, latest.current.dwdmSites);
      m.addSource("links", { type: "geojson", data: d.links });
      m.addSource("secondary", { type: "geojson", data: d.secondary });
      m.addSource("primary", { type: "geojson", data: d.primary });
      m.addSource("pops", { type: "geojson", data: d.pops });
      m.addSource("sw-pulses", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addSource("dwdm-bolts", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "links", type: "line", source: "links", paint: { "line-offset": ["get", "offset"], "line-color": ["match", ["get", "state"], "up", online, "down", down, neutral], "line-width": 4, "line-opacity": 0.8 } });
      m.addLayer({ id: "secondary", type: "line", source: "secondary", paint: { "line-color": standby, "line-width": 4, "line-dasharray": [2, 2] } });
      m.addLayer({ id: "primary", type: "line", source: "primary", paint: { "line-color": signal, "line-width": 4 } });
      m.addLayer({ id: "link-flow", type: "line", source: "links", filter: ["all", ["==", ["get", "flowing"], true], ["==", ["get", "dwdm"], true]], paint: { "line-offset": ["get", "offset"], "line-color": ["match", ["get", "state"], "up", online, signal], "line-width": 4, "line-dasharray": [1, 3] } });
      m.addLayer({ id: "dwdm-lines", type: "line", source: "links", filter: ["==", ["get", "dwdm"], true], paint: { "line-offset": ["get", "offset"], "line-color": ["case", ["==", ["get", "state"], "unknown"], neutral, fiber], "line-width": 4, "line-opacity": 0.85 } });
      m.addLayer({ id: "sw-pulse-glow", type: "circle", source: "sw-pulses", filter: ["==", ["get", "tail"], 0], paint: { "circle-color": ["case", ["get", "up"], online, signal], "circle-radius": 8, "circle-blur": 1, "circle-opacity": 0.75 } });
      m.addLayer({ id: "sw-pulse-core", type: "circle", source: "sw-pulses", paint: { "circle-color": ["case", ["get", "up"], online, signal], "circle-radius": ["-", 3, ["*", 0.5, ["get", "tail"]]], "circle-stroke-color": ["case", ["get", "up"], online, signal], "circle-stroke-width": ["case", ["==", ["get", "tail"], 0], 1, 0], "circle-opacity": ["-", 1, ["*", 0.18, ["get", "tail"]]] } });
      if (ctx) m.addLayer({ id: "dwdm-bolts", type: "symbol", source: "dwdm-bolts", layout: { "icon-image": "fiber-bolt", "icon-allow-overlap": true, "icon-ignore-placement": true } });
      m.addLayer({ id: "link-suspect", type: "line", source: "links", filter: ["in", ["get", "state"], ["literal", ["suspect", "degraded"]]], paint: { "line-offset": ["get", "offset"], "line-color": ["match", ["get", "state"], "degraded", cssVar("--attenuated"), standby], "line-width": 4 } });
      m.addLayer({ id: "link-down", type: "line", source: "links", filter: ["==", ["get", "state"], "down"], paint: { "line-offset": ["get", "offset"], "line-color": down, "line-width": 4 } });
      m.addLayer({
        id: "link-route-labels",
        type: "symbol",
        source: "links",
        filter: ["!=", ["get", "routeLabel"], ""],
        layout: { "symbol-placement": "line", "text-field": ["get", "routeLabel"], "text-size": 11, "text-offset": ["get", "routeLabelOffset"], "text-allow-overlap": false, "text-padding": 4 },
        paint: { "text-color": cssVar("--map-label"), "text-halo-color": outline, "text-halo-width": 2 },
      });
      m.addLayer({ id: "ping-alert", type: "circle", source: "pops", filter: ["==", ["get", "ping"], true], paint: { "circle-radius": 14, "circle-color": down, "circle-opacity": 0.5 } });
      m.addLayer({ id: "pops", type: "circle", source: "pops", paint: { "circle-radius": 7, "circle-color": ["match", ["get", "state"], "ok", online, "warn", standby, "down", down, "unknown", neutral, signal], "circle-stroke-color": ["case", ["get", "onDwdm"], cssVar("--dwdm-route"), outline], "circle-stroke-width": ["case", ["get", "onDwdm"], 4, 3] } });
      m.addLayer({
        id: "pop-labels",
        type: "symbol",
        source: "pops",
        // Try all sides against actual rendered labels, including nearby cities and OLP routes.
        // Forced alternation every two points still overlaps when three equipment share a site.
        layout: { "text-field": ["get", "label"], "text-size": 11, "text-max-width": 10, "text-variable-anchor": ["bottom", "top", "right", "left", "bottom-right", "bottom-left", "top-right", "top-left"], "text-radial-offset": 1.2, "text-justify": "auto", "text-padding": 4, "text-allow-overlap": false },
        paint: { "text-color": cssVar("--map-label"), "text-halo-color": outline, "text-halo-width": 2 },
      });
      const showLink = (e: maplibregl.MapLayerMouseEvent) => {
        // Let point clicks list colocated equipment instead of replacing their popup.
        if (m.queryRenderedFeatures(e.point, { layers: ["pops"] }).length) return;
        const id = Number(e.features?.[0]?.properties?.["id"]);
        const current = latest.current;
        const link = current.network.links.find((l) => l.id === id);
        if (!link) return;
        const fromPop = current.network.pops.find((p) => p.id === link.from_pop);
        const toPop = current.network.pops.find((p) => p.id === link.to_pop);
        const from = fromPop?.name ?? "?";
        const to = toPop?.name ?? "?";
        const state = linkVisualState(link, current.zabbix, { from: fromPop, to: toPop });
        const labels = { up: link.monitor_kind === "padtec_loss" ? "Line sem alarme de perda de sinal" : link.monitor_kind === "padtec_spvl" ? "Canal de supervisão ativo" : link.monitor_kind === "dci_osc_pair" ? "OSC das duas pontas ativo" : "Porta ativa", down: "Ligação caída", unknown: "Estado indisponível", unmonitored: "Ligação cadastrada · sem monitoramento", suspect: "Alarme nas duas pontas · falha do trecho não confirmada", degraded: link.monitor_kind === "olp_power" ? "Uma rota da proteção caída · tráfego pela outra" : "Sinal óptico atenuado" };
        const message = current.zabbix?.byLink?.[String(id)]?.message;
        new maplibregl.Popup({ offset: 12 }).setLngLat(e.lngLat)
          .setHTML(`<strong>${escapeHtml(from)} ↔ ${escapeHtml(to)}</strong><br/>${mapDistanceDescription(fromPop, toPop)}${link.distance_km > 0 ? `<br/>Distância cadastrada: ${link.distance_km.toLocaleString("pt-BR")} km` : ""}<br/>${labels[state]}${message && message !== labels[state] ? `<br/>${escapeHtml(message)}` : ""}${repairNote(link, current.zabbix) ? `<br/><strong>${escapeHtml(repairNote(link, current.zabbix))}</strong>` : ""}`).addTo(m);
      };
      m.on("click", "links", showLink);
      m.on("mouseenter", "links", () => (m.getCanvas().style.cursor = "pointer"));
      m.on("mouseleave", "links", () => (m.getCanvas().style.cursor = ""));
      m.on("click", "pops", (e: maplibregl.MapLayerMouseEvent) => {
        const f = e.features?.[0];
        if (!f) return;
        const ids = JSON.parse(String(f.properties?.["ids"] ?? "[]")) as number[];
        latestPick.current?.(ids);
        const current = latest.current;
        const members = current.network.pops.filter((p) => ids.includes(p.id));
        const label: Record<string, string> = { ok: "Zabbix: sem alertas", warn: "Zabbix: alerta", down: "Zabbix: crítico", unknown: "Zabbix: host não encontrado" };
        const html = members.map((p) => {
          const status = current.zabbix?.enabled ? current.zabbix.byName[p.name] : undefined;
          const state = current.zabbix?.enabled ? (status?.state ?? "unknown") : "none";
          const extra = (label[state] ? `<br/><em>${label[state]}</em>` : "") + (status?.problems.slice(0, 5) ?? []).map((x) => `<br/>• ${escapeHtml(x.name)}`).join("");
          const repairs = current.network.links.filter((l) => (l.from_pop === p.id || l.to_pop === p.id) && repairNote(l, current.zabbix))
            .map((l) => { const st = linkVisualState(l, current.zabbix, { from: current.network.pops.find((x) => x.id === l.from_pop), to: current.network.pops.find((x) => x.id === l.to_pop) }); return `<br/>${st === "down" ? "⚠ " : ""}${escapeHtml(repairNote(l, current.zabbix))}${st === "down" ? " · rota caída" : ""}`; }).join("");
          return `<section class="map-equipment"><strong>${escapeHtml(p.name)}</strong><br/><span class="map-equipment-city">${escapeHtml(p.city)}</span>${current.dwdmSites.includes(p.id) ? "<br/><em>Rota DWDM passa por este switch</em>" : ""}${extra}${repairs}</section>`;
        }).join("");
        const coords = (f.geometry as { coordinates: number[] }).coordinates as [number, number];
        new maplibregl.Popup({ offset: 12 })
          .setLngLat(coords)
          .setHTML(html)
          .addTo(m);
      });
      m.on("mouseenter", "pops", () => (m.getCanvas().style.cursor = "pointer"));
      m.on("mouseleave", "pops", () => (m.getCanvas().style.cursor = ""));
       m.on("moveend", () => {
        const current = latest.current;
        const d = buildData(current.network, current.channelId, current.zabbix, m, current.dwdmSites);
        (m.getSource("pops") as maplibregl.GeoJSONSource).setData(d.pops);
        (m.getSource("links") as maplibregl.GeoJSONSource).setData(d.links);
         (m.getSource("primary") as maplibregl.GeoJSONSource).setData(d.primary);
         (m.getSource("secondary") as maplibregl.GeoJSONSource).setData(d.secondary);
         if (!motion.matches) updateBolts(performance.now());
      });
      const target = latestFocus.current;
      if (target) m.flyTo({ center: [target.lng, target.lat], zoom: 10, duration: 900 });
      else fit(m, latest.current.network, latest.current.channelId);
      updateMotion();
    });
    return () => {
      cancelAnimationFrame(frame);
      motion.removeEventListener("change", updateMotion);
      m.remove();
    };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m || !m.getSource("pops") || !m.getSource("links")) return;
    const d = buildData(network, channelId, zabbix, m, dwdmSites);
    (m.getSource("links") as maplibregl.GeoJSONSource).setData(d.links);
    (m.getSource("pops") as maplibregl.GeoJSONSource).setData(d.pops);
    (m.getSource("primary") as maplibregl.GeoJSONSource).setData(d.primary);
    (m.getSource("secondary") as maplibregl.GeoJSONSource).setData(d.secondary);
  }, [network, channelId]);

  // Reframe only for an explicit channel change, never for a data refresh or list click.
  useEffect(() => {
    const m = map.current;
    if (m?.getSource("pops")) fit(m, latest.current.network, channelId);
  }, [channelId]);

  useEffect(() => {
    const m = map.current;
    if (!m || !m.getSource("pops") || !m.getSource("links")) return;
    const d = buildData(network, channelId, zabbix, m, dwdmSites);
    (m.getSource("pops") as maplibregl.GeoJSONSource).setData(d.pops);
    (m.getSource("links") as maplibregl.GeoJSONSource).setData(d.links);
  }, [zabbix]);

  if (error)
    return (
      <div className="flex h-full w-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
        <div>
          <p className="mb-2 font-semibold text-foreground">Não foi possível desenhar o mapa neste navegador.</p>
          <p>Verifique se a "aceleração de hardware" (WebGL) está ativada no navegador.</p>
          <p className="mt-2 font-mono text-xs">{error}</p>
        </div>
      </div>
    );
  return (
    <div className="relative h-full w-full">
      <div ref={el} className="h-full w-full" />
      <MapSearch pops={network.pops} onPick={(pop) => map.current?.flyTo({ center: [pop.lng, pop.lat], zoom: 12, duration: 900 })} />
    </div>
  );
}

function MapSearch({ pops, onPick }: { pops: Network["pops"]; onPick: (p: Network["pops"][number]) => void }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const results = searchPops(pops, q);
  const pick = (p: Network["pops"][number]) => { onPick(p); setQ(p.city || p.name); setOpen(false); };
  return (
    <div className="absolute left-1/2 top-3 z-10 w-72 max-w-[calc(100%-6rem)] -translate-x-1/2">
      <input
        type="search" aria-label="Buscar cidade ou equipamento" placeholder="Buscar cidade ou equipamento"
        value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => { if (e.key === "Enter" && results[0]) pick(results[0]); if (e.key === "Escape") setOpen(false); }}
        className="w-full rounded-md border border-border bg-card/95 px-3 py-2 text-sm text-foreground shadow-lg outline-hidden placeholder:text-muted-foreground focus:ring-2 focus:ring-ring"
      />
      {open && q.trim() && (
        <ul className="mt-1 max-h-72 overflow-auto rounded-md border border-border bg-card/95 text-sm shadow-lg">
          {results.length ? results.map((p) => (
            <li key={p.id}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)} className="block w-full px-3 py-2 text-left hover:bg-muted">
                <span className="text-foreground">{p.city || p.name}</span>
                <span className="ml-2 text-xs text-muted-foreground">{p.name}</span>
              </button>
            </li>
          )) : <li className="px-3 py-2 text-muted-foreground">Nenhum ponto encontrado</li>}
        </ul>
      )}
    </div>
  );
}

function fit(m: maplibregl.Map, net: Network, channelId: number | null) {
  const ch = net.channels.find((c) => c.id === channelId);
  const ids = ch ? [...ch.primary_path, ...ch.secondary_path] : net.pops.map((p) => p.id);
  const pts = net.pops.filter((p) => ids.includes(p.id));
  if (pts.length === 0) return;
  const b = new maplibregl.LngLatBounds();
  pts.forEach((p) => b.extend([p.lng, p.lat]));
  m.fitBounds(b, { padding: 80, maxZoom: 9, duration: 600 });
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
}
