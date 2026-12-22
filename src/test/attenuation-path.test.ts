import { describe, expect, it } from "vitest";
import { findHops, hopDrop, rxDrop, worstHop, type SpanPort, type SpanReading } from "@/lib/attenuation-path";

const links = [
  { id: 1, from_pop: 10, to_pop: 20 }, { id: 2, from_pop: 30, to_pop: 20 }, { id: 3, from_pop: 30, to_pop: 40 },
  { id: 4, from_pop: 20, to_pop: 30 }, { id: 5, from_pop: 10, to_pop: 50 },
];
const port = (id: string, current: number | null, maximum: number | null): SpanPort => ({
  rxItemId: id, host: "h", port: id, state: current === null ? "unavailable" : "reading", current, clock: 1,
  maximum: maximum === null ? null : { rx: maximum, clock: 0 }, drop: rxDrop(current, maximum),
});

describe("Localizador de atenuação", () => {
  it("lista os trechos em ordem entre os dois pontos e mantém cabos paralelos juntos", () => {
    expect(findHops(links, [10], [40])).toEqual([
      { from: 10, to: 20, linkIds: [1] }, { from: 20, to: 30, linkIds: [2, 4] }, { from: 30, to: 40, linkIds: [3] },
    ]);
  });
  it("aceita ponto agrupado e não inventa caminho quando não há ligação", () => {
    expect(findHops(links, [99, 20], [40])?.map((h) => h.linkIds)).toEqual([[2, 4], [3]]);
    expect(findHops(links, [10], [77])).toBeNull();
    expect(findHops(links, [10], [10])).toBeNull();
  });
  it("mede a queda só pelo Rx: -17 para -20 perdeu 3 dB; sem leitura não vira zero", () => {
    expect(rxDrop(-20, -17)).toBe(3);
    expect(rxDrop(-17, -17)).toBe(0);
    expect(rxDrop(null, -17)).toBeNull();
    expect(rxDrop(-20, null)).toBeNull();
  });
  it("destaca o trecho com a maior queda e nunca um trecho sem leitura", () => {
    const hops = findHops(links, [10], [40])!;
    const spans: SpanReading[] = [
      { linkId: 1, ports: [port("a", -18.5, -18)] },
      { linkId: 2, ports: [port("b", -21, -20.8)] }, { linkId: 4, ports: [port("c", -24.2, -20)] },
      { linkId: 3, ports: [port("d", null, -19)] },
    ];
    expect(hopDrop(hops[1]!, spans)).toBe(4.2);
    expect(hopDrop(hops[2]!, spans)).toBeNull();
    expect(worstHop(hops, spans)).toBe(1);
    expect(worstHop(hops, [{ linkId: 1, ports: [port("a", -18, -18)] }])).toBe(-1);
  });
});
