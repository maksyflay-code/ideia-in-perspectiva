import { describe, expect, it } from "vitest";
import { attenuationStatus, combineStatus, interfacePrefix } from "@/lib/attenuation";
const now = 1_000_000_000_000, clock = String(now / 1000);
describe("atenuação nos switches da rota DWDM", () => {
  it("vermelho quando Rx está no limite ou abaixo", () => {
    expect(attenuationStatus({ rx: "-40", threshold: "-18.99", clock }, now)?.state).toBe("down");
  });
  it("amarelo quando Rx está a até 3 dB do limite", () => {
    expect(attenuationStatus({ rx: "-17", threshold: "-18.99", clock }, now)?.state).toBe("degraded");
  });
  it("verde quando sobra margem", () => {
    expect(attenuationStatus({ rx: "-9.73", threshold: "-18.99", clock }, now)?.state).toBe("up");
  });
  it("porta caída prevalece", () => {
    expect(combineStatus({ state: "down", message: "x" }, { state: "up", message: "y" })?.state).toBe("down");
  });
  it("casa a mesma porta pelo nome", () => {
    expect(interfacePrefix("Interface ten-gigabit-ethernet-1/1/1 - FO-X: Operational status")).toBe(interfacePrefix("Interface ten-gigabit-ethernet-1/1/1 - FO-X: Optical module rx power"));
  });
});
import { filterNetwork } from "@/lib/map-layout";
describe("mapa rota DWDM", () => {
  it("desenha o trecho DWDM entre switches mesmo sem ligação de switch", () => {
    const p = (id: number, name: string, lat: number) => ({ id, name, city: "", lat, lng: 0, notes: "" });
    const net = { pops: [p(1, "sw-a", 0), p(2, "padtec-a", 0.001), p(3, "sw-b", 1), p(4, "padtec-b", 1.001)], links: [{ id: 9, from_pop: 2, to_pop: 4, distance_km: 5, zabbix_host: "", zabbix_item: "" }], channels: [] };
    const r = filterNetwork(net, "rota");
    expect(r.links.map((l) => [l.from_pop, l.to_pop])).toEqual([[1, 3]]);
  });
});
