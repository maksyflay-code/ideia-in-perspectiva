import { describe, expect, it } from "vitest";
import { planZabbixChannels, ZABBIX_CHANNELS } from "../lib/channel-catalog";

const pops = [
  { id: 1, name: "eci-fsa" }, { id: 2, name: "eci-riachao" }, { id: 3, name: "eci-cafarnaum" },
  { id: 4, name: "eci-serrinha" }, { id: 5, name: "eci-jacobina" },
  { id: 6, name: "padtec-euclides" }, { id: 7, name: "padtec-cicero" }, { id: 8, name: "padtec-pombal" },
  { id: 9, name: "sw-fsa" },
];
const links = [
  { id: 1, from_pop: 1, to_pop: 2 }, { id: 2, from_pop: 2, to_pop: 3 },
  { id: 3, from_pop: 1, to_pop: 4 }, { id: 4, from_pop: 4, to_pop: 5 }, { id: 5, from_pop: 5, to_pop: 3 },
  { id: 6, from_pop: 6, to_pop: 7 }, { id: 7, from_pop: 6, to_pop: 8 }, { id: 8, from_pop: 8, to_pop: 7 },
  { id: 9, from_pop: 1, to_pop: 9 }, { id: 10, from_pop: 9, to_pop: 3 },
];

describe("canais vistos no Zabbix", () => {
  const plan = planZabbixChannels(pops, links, []);
  const byName = (n: string) => plan.planned.find((c) => c.name === n);

  it("sugere o caminho com menos trechos DWDM entre as duas pontas, sem passar por switch", () => {
    expect(byName("CH14 FSA ↔ Cafarnaum")?.primary_path).toEqual([1, 2, 3]);
    expect(byName("CH14 FSA ↔ Cafarnaum")?.secondary_path).toEqual([]);
  });

  it("canal com proteção recebe rota reserva que não repete trecho da principal", () => {
    const c = byName("CH26 Euclides ↔ Cícero Dantas");
    expect(c?.primary_path).toEqual([6, 7]);
    expect(c?.secondary_path).toEqual([6, 8, 7]);
  });

  it("não cadastra canal com ponta ausente e informa o motivo", () => {
    expect(byName("CH29 Serrinha ↔ Tucano")).toBeUndefined();
    expect(plan.skipped.find((s) => s.name === "CH29 Serrinha ↔ Tucano")?.reason).toBe("ponto padtec-serrinha não cadastrado");
  });

  it("nunca altera um canal que já existe com o mesmo nome", () => {
    const again = planZabbixChannels(pops, links, ["CH14 FSA ↔ Cafarnaum"]);
    expect(again.existing).toEqual(["CH14 FSA ↔ Cafarnaum"]);
    expect(again.planned.some((c) => c.name === "CH14 FSA ↔ Cafarnaum")).toBe(false);
  });

  it("siglas sem confirmação (LFS, JPE) ficam fora do cadastro", () => {
    expect(ZABBIX_CHANNELS.some((c) => /LFS|JPE/.test(c.name))).toBe(false);
  });
});
