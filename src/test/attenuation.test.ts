import { describe, expect, it } from "vitest";
import { sortLowPorts, attenuationStatus, combineStatus, interfacePrefix } from "@/lib/attenuation";
const now = 1_000_000_000_000, clock = String(now / 1000);
describe("atenuação nos switches ", () => {
  it("sinal abaixo do limite nunca fica vermelho com a porta up", () => {
    const st = attenuationStatus({ rx: "-40", threshold: "-18.99", clock }, now);
    expect(st?.state).toBe("degraded");
    expect(combineStatus({ state: "up", message: "Porta ativa" }, st)?.state).toBe("degraded");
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
describe("lista de portas com sinal baixo", () => {
  it("ordena da menor folga para a maior", () => {
    const l = (linkId: number, rx: number) => ({ linkId, host: "", port: "", rx, threshold: -20, state: "degraded" as const });
    expect(sortLowPorts([l(1, -18), l(2, -25), l(3, -19.5)]).map((x) => x.linkId)).toEqual([2, 3, 1]);
  });
});
