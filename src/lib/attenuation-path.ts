/** One hop of the chosen path; parallel cables between the same two points stay together but keep their own IDs. */
export type PathHop = { from: number; to: number; linkIds: number[] };
type PathLink = { id: number; from_pop: number; to_pop: number };

/**
 * Fewest-hop path between two picked markers (a merged marker carries several point IDs).
 * It is inferred from the registered links, not a confirmed fiber route.
 */
export function findHops(links: PathLink[], from: number[], to: number[]): PathHop[] | null {
  const target = new Set(to);
  if (!from.length || !to.length || from.some((id) => target.has(id))) return null;
  const neighbours = new Map<number, number[]>();
  const add = (a: number, b: number) => { const list = neighbours.get(a) ?? []; if (!list.includes(b)) list.push(b); neighbours.set(a, list); };
  for (const l of [...links].sort((a, b) => a.id - b.id)) { add(l.from_pop, l.to_pop); add(l.to_pop, l.from_pop); }
  const previous = new Map<number, number | null>(from.map((id) => [id, null]));
  const queue = [...from];
  let end: number | undefined;
  while (queue.length && end === undefined) {
    const node = queue.shift()!;
    for (const next of neighbours.get(node) ?? []) {
      if (previous.has(next)) continue;
      previous.set(next, node);
      if (target.has(next)) { end = next; break; }
      queue.push(next);
    }
  }
  if (end === undefined) return null;
  const hops: PathHop[] = [];
  for (let node = end, back = previous.get(node); back !== null && back !== undefined; node = back, back = previous.get(node)) {
    const a = back, b = node;
    hops.unshift({ from: a, to: b, linkIds: links.filter((l) => (l.from_pop === a && l.to_pop === b) || (l.from_pop === b && l.to_pop === a)).map((l) => l.id) });
  }
  return hops;
}

export type SpanPort = {
  rxItemId: string; host: string; port: string;
  state: "reading" | "no-light" | "unavailable";
  current: number | null; clock: number | null;
  /** Highest valid Rx of the chosen period, never an average. */
  maximum: { rx: number; clock: number } | null;
  /** dB lost against that maximum; null without both real readings. */
  drop: number | null;
};
export type SpanReading = { linkId: number; ports: SpanPort[] };
export type SpanResult = { spans: SpanReading[]; updatedAt: number; error: string };

/** Rx only, at the two-decimal precision shown to the operator. A more negative Rx is worse. */
export function rxDrop(current: number | null, maximum: number | null) {
  if (current === null || maximum === null || !Number.isFinite(current) || !Number.isFinite(maximum)) return null;
  return Math.max(0, (Math.round(maximum * 100) - Math.round(current * 100)) / 100);
}

/** Largest loss among the ports of a hop; null when no port has both readings. */
export function hopDrop(hop: PathHop, spans: SpanReading[]) {
  const drops = spans.filter((s) => hop.linkIds.includes(s.linkId)).flatMap((s) => s.ports).map((p) => p.drop).filter((d): d is number => d !== null);
  return drops.length ? Math.max(...drops) : null;
}

/** Index of the hop with the largest real loss; a hop without readings is never treated as healthy or as the worst. */
export function worstHop(hops: PathHop[], spans: SpanReading[]) {
  let worst = -1, value = 0;
  hops.forEach((hop, index) => { const drop = hopDrop(hop, spans); if (drop !== null && drop > value) { worst = index; value = drop; } });
  return worst;
}
