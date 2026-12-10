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
