import { describe, expect, it } from "vitest";
import { dwdmSiteSwitches } from "@/lib/map-layout";

const p = (id: number, name: string, lat: number) => ({ id, name, city: "", lat, lng: 0, notes: "" });

describe("switches por onde passa o DWDM", () => {
  it("destaca só o switch no mesmo local de um DWDM", () => {
    const pops = [p(1, "sw-a", 0), p(2, "padtec-a", 0.001), p(3, "sw-b", 1), p(4, "eci-c", 2), p(5, "sw-c", 2.02)];
    expect(dwdmSiteSwitches(pops).map((x) => x.id)).toEqual([1, 5]);
  });
  it("switch a mais de ~3 km do DWDM não é destacado", () => {
    expect(dwdmSiteSwitches([p(1, "sw-a", 0), p(2, "padtec-a", 0.05)])).toEqual([]);
  });
});
