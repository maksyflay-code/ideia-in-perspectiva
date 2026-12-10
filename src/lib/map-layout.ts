import type { Network, Pop } from "./network.types";

type Camera = {
  project(coords: [number, number]): { x: number; y: number };
  unproject(point: [number, number]): { lng: number; lat: number };
};

export function equipmentType(name: string) {
  if (/^padtec-/i.test(name)) return "padtec";
  if (/^eci-/i.test(name)) return "eci";
  if (/^parks-/i.test(name)) return "parks";
  if (/^dci-datacom-/i.test(name)) return "datacom";
  return "sw";
}

/** Marker label: switches show only the site name, DWDM keeps the brand on its own line. */
export function mapLabel(name: string) {
  if (equipmentType(name) === "sw") return name.replace(/^sw-/i, "");
  if (equipmentType(name) === "datacom") return name.replace(/^dci-datacom-/i, "datacom\n");
  return name.replace(/^(padtec|eci|parks)-/i, "$1\n");
}

/** Screen-only displacement; both markers and fiber paths use these positions. */
export function displayPositions(pops: Pop[], camera?: Camera) {
  const positions = new Map(pops.map((p) => [p.id, [p.lng, p.lat] as [number, number]]));
  if (!camera) return positions;
  const groups: Pop[][] = [];
  for (const pop of pops) {
    const point = camera.project([pop.lng, pop.lat]);
    // Only colocated equipment (same site, ~3 km) is spread; compare with the group's first
    // member so zoomed-out maps never chain whole regions into one long row.
    const group = groups.find(([first]) => {
      if (!first || Math.hypot(pop.lng - first.lng, pop.lat - first.lat) > 0.03) return false;
      const other = camera.project([first.lng, first.lat]);
      return Math.hypot(point.x - other.x, point.y - other.y) <= 22;
    });
    if (group) group.push(pop);
    else groups.push([pop]);
  }
  for (const group of groups) {
    if (group.length < 2) continue;
    const points = group.map((p) => camera.project([p.lng, p.lat]));
    const cx = points.reduce((n, p) => n + p.x, 0) / points.length;
    const cy = points.reduce((n, p) => n + p.y, 0) / points.length;
    // Side by side, 24px apart, so each equipment keeps its own Zabbix color.
    const sorted = [...group].sort((a, b) => equipmentType(a.name).localeCompare(equipmentType(b.name)) || a.name.localeCompare(b.name));
    sorted.forEach((pop, i) => {
      const at = camera.unproject([cx + (i - (sorted.length - 1) / 2) * 24, cy]);
      positions.set(pop.id, [at.lng, at.lat]);
    });
  }
  return positions;
}

export function isDwdmLink(from: Network["pops"][number], to: Network["pops"][number]) {
  return equipmentType(from.name) !== "sw" && equipmentType(to.name) !== "sw";
}
/** Splits the saved network into the switch map or the DWDM (Padtec/ECI) map without copying data. */
export type MapKind = "sw" | "dwdm" | "rota";
/** Switches colocated (~3 km) with a DWDM site, i.e. the switches the DWDM path passes through. */
export function dwdmSiteSwitches(pops: Pop[]) {
  const dwdm = pops.filter((p) => equipmentType(p.name) !== "sw");
  return pops.filter((p) => equipmentType(p.name) === "sw" && dwdm.some((d) => Math.hypot(d.lng - p.lng, d.lat - p.lat) <= 0.03));
}
export function filterNetwork(net: Network, kind: MapKind): Network {
  const pops = kind === "rota" ? dwdmSiteSwitches(net.pops) : net.pops.filter((p) => (equipmentType(p.name) === "sw") === (kind === "sw"));
  const ids = new Set(pops.map((p) => p.id));
  if (kind === "rota") return { pops, links: routeLinks(net, pops, ids), channels: [] };
  return {
    pops,
    links: net.links.filter((l) => ids.has(l.from_pop) && ids.has(l.to_pop)),
    channels: net.channels.filter((c) => [...c.primary_path, ...c.secondary_path].every((id) => ids.has(id))),
  };
}

/** Switch links among DWDM-site switches, plus one path segment per DWDM span that no switch link covers yet. */
function routeLinks(net: Network, sws: Pop[], ids: Set<number>) {
  const links = net.links.filter((l) => ids.has(l.from_pop) && ids.has(l.to_pop));
  const key = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  const have = new Set(links.map((l) => key(l.from_pop, l.to_pop)));
  const byId = new Map(net.pops.map((p) => [p.id, p]));
  const nearest = (d: Pop | undefined) => {
    if (!d || equipmentType(d.name) === "sw") return undefined;
    let best: Pop | undefined, dist = 0.03;
    for (const s of sws) { const h = Math.hypot(s.lng - d.lng, s.lat - d.lat); if (h <= dist) { best = s; dist = h; } }
    return best;
  };
  let virtual = -1;
  for (const l of net.links) {
    const a = nearest(byId.get(l.from_pop)), b = nearest(byId.get(l.to_pop));
    if (!a || !b || a.id === b.id || have.has(key(a.id, b.id))) continue;
    have.add(key(a.id, b.id));
    links.push({ id: virtual--, from_pop: a.id, to_pop: b.id, distance_km: l.distance_km, zabbix_host: "", zabbix_item: "", notes: "Caminho do DWDM · sem porta de switch cadastrada neste trecho" });
  }
  return links;
}
