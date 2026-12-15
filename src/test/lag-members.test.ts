import { describe, expect, it } from "vitest";
import { lagBase, matchLagMembers, memberBase } from "@/lib/lag-members";

const rx = (id: string, port: string) => ({ itemid: id, name: `Interface ${port}: Optical module rx power` });

describe("Portas físicas das LAGs", () => {
  it("LAG-MAIRI do sw-capimgrosso encontra MAIRI1, MAIRI2 e MAIRI3 e ignora outras saídas", () => {
    const items = [
      rx("94748", "ten-gigabit-ethernet-1/1/1 - MAIRI1"),
      rx("94749", "ten-gigabit-ethernet-1/1/2 - MAIRI2"),
      rx("94750", "ten-gigabit-ethernet-1/1/3 - MAIRI3"),
      rx("94751", "ten-gigabit-ethernet-1/1/5 - VILACARDOSO-CABO-NOVO"),
      rx("169760", "hundred-gigabit-ethernet-1/1/2 - VILACARDOSO-100G1"),
    ];
    expect(matchLagMembers("Interface lag-1 - LAG-MAIRI: Operational status", items).map((i) => i.itemid))
      .toEqual(["94748", "94749", "94750"]);
  });

  it("porta física não é tratada como LAG e sufixos de velocidade são removidos", () => {
    expect(lagBase("Interface ten-gigabit-ethernet-1/1/2 - MAIRI-10G1: Operational status")).toBeNull();
    expect(memberBase("Interface hundred-gigabit-ethernet-1/1/13 - PICOS-100G1: Optical module rx power")).toBe("PICOS");
    expect(memberBase("Interface lag-2 - LAG-FORTALEZA: Optical module rx power")).toBeNull();
  });

  it("não inventa membros quando nenhum nome corresponde", () => {
    expect(matchLagMembers("Interface lag-3 - LAG-MAIRI: Operational status", [rx("1", "ten-gigabit-ethernet-1/1/1 - MIGUELCALMON1")])).toEqual([]);
  });
});
