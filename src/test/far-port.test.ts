import { describe, expect, it } from "vitest";
import { matchFarPort, switchSite } from "@/lib/far-port";

const rx = (...labels: string[]) => labels.map((l, n) => ({ itemid: String(n + 1), name: `Interface ten-gigabit-ethernet-1/1/${n + 1} - ${l}: Optical module rx power` }));
const sites = ["PATAIBA", "SATIRODIAS", "CAPIMGROSSO", "MAIRI", "BONFIM", "BONFIM2", "FILADELFIA", "AGUAFRIA", "IRARA"];
const far = (local: string, a: string, b: string, l: string[], f: string[]) =>
  matchFarPort(`Interface x - ${local}: Optical module rx power`, switchSite(a), switchSite(b), rx(...l), rx(...f), sites)?.name.match(/ - (.*):/)?.[1] ?? null;

describe("porta da outra ponta do mesmo trecho", () => {
  it("pareia pelo número quando há várias portas entre os dois switches", () => {
    const l = ["SERRINHA1", "SATIRODIAS1", "SATIRODIAS2"], f = ["NOVASOURE1", "PATAIBA1", "PATAIBA2"];
    expect(far("SATIRODIAS1", "sw-pataiba", "sw-satirodias", l, f)).toBe("PATAIBA1");
    expect(far("SATIRODIAS2", "sw-pataiba", "sw-satirodias", l, f)).toBe("PATAIBA2");
  });
  it("aceita nome abreviado e velocidade só de um lado", () => {
    expect(far("MAIRI3", "sw-capimgrosso", "sw-mairi", ["MAIRI1", "MAIRI2", "MAIRI3"], ["CAPIM1", "CAPIM2", "CAPIM3", "PIRITIBA1"])).toBe("CAPIM3");
    expect(far("IRARA-10G2", "sw-aguafria", "sw-irara", ["IRARA-10G1", "IRARA-10G2"], ["AGUAFRIA1", "AGUAFRIA2"])).toBe("AGUAFRIA2");
  });
  it("pareia porta única de cada lado mesmo sem número", () => {
    expect(far("FILADELFIA-100G1", "sw-bonfim", "sw-filadelfia", ["FILADELFIA-100G1"], ["BONFIM-100G"])).toBe("BONFIM-100G");
  });
  it("não adivinha quando há dúvida", () => {
    // duas portas com o mesmo número e velocidades diferentes contra uma única do outro lado
    expect(far("FILADELFIA-10G1", "sw-bonfim", "sw-filadelfia", ["FILADELFIA-100G1", "FILADELFIA-10G1"], ["BONFIM-100G"])).toBeNull();
    // BONFIM pertence ao sw-bonfim, não ao sw-bonfim2
    expect(far("FILADELFIA-10G1", "sw-bonfim2", "sw-filadelfia", ["FILADELFIA-10G1"], ["BONFIM-100G"])).toBeNull();
    // porta local que não aponta para o vizinho
    expect(far("SERRINHA1", "sw-pataiba", "sw-satirodias", ["SERRINHA1"], ["PATAIBA1"])).toBeNull();
    expect(far("MAIRI1", "sw-capimgrosso", "sw-mairi", ["MAIRI1", "MAIRI2"], ["PIRITIBA1"])).toBeNull();
  });
});
