import { describe, expect, it } from "vitest";
import { coordinateDistanceKm, mapDistanceDescription } from "@/lib/map-distance";

describe("Distância pelas localizações cadastradas", () => {
  it("calcula a distância geográfica e não uma distância arbitrária cadastrada", () => {
    expect(coordinateDistanceKm({ lat: 0, lng: 0 }, { lat: 0, lng: 1 })).toBeCloseTo(111.195, 3);
    expect(mapDistanceDescription({ lat: 0, lng: 0 }, { lat: 0, lng: 1 })).toBe("111,2 km em linha reta");
  });
  it("equipamentos na mesma localização têm distância zero", () => {
    expect(coordinateDistanceKm({ lat: -9.39580273, lng: -40.48869702 }, { lat: -9.39580273, lng: -40.48869702 })).toBe(0);
  });
  it("não inventa distância quando faltam localizações válidas", () => {
    expect(coordinateDistanceKm(undefined, { lat: 0, lng: 0 })).toBeUndefined();
    expect(coordinateDistanceKm({ lat: 91, lng: 0 }, { lat: 0, lng: 0 })).toBeUndefined();
    expect(mapDistanceDescription({ lat: NaN, lng: 0 }, { lat: 0, lng: 0 })).toBe("Distância em linha reta indisponível");
  });
  it("a direção do enlace não altera a distância", () => {
    const a = { lat: -12, lng: -39 }, b = { lat: -11, lng: -40 };
    expect(coordinateDistanceKm(a, b)).toBe(coordinateDistanceKm(b, a));
  });
});