import { describe, expect, it } from "vitest";
import { padtecAttenuation } from "@/lib/padtec-attenuation";
const z = (name: string) => ({ "padtec-serrinha": { problems: [{ name, severity: 2 }] } });
describe("alarmes de atenuação Padtec", () => {
  it("lê canal, vizinho e rota de proteção", () => {
    const [a] = padtecAttenuation(z("POP: SERRINHA - OPS-HA#803 - CH29 <> TUC - OPS A - Rota de proteção com margem de segurança < 1.5 dBm"));
    expect(a).toMatchObject({ pop: "padtec-serrinha", site: "SERRINHA", equipment: "OPS-HA#803", channel: "CH29", peer: "TUC", route: "proteção" });
  });
  it("lê rota de trabalho sem <>", () => {
    expect(padtecAttenuation(z("POP: EUCLIDES - OPS-HA#1002 - CH26 - CDT - OPS A - Rota de trabalho com margem de segurança < 1.5 dBm"))[0]).toMatchObject({ channel: "CH26", peer: "CDT", route: "trabalho" });
  });
  it("ignora alarmes que não são de atenuação", () => {
    expect(padtecAttenuation(z("POP: CIPO_SPVL-HB#3993 - SPVL não está respondendo"))).toEqual([]);
  });
});
describe("alarmes de atenuação de outros DWDM", () => {
  it("inclui Datacom OLP com a Line", () => {
    const [a] = padtecAttenuation({ "dci-datacom-juazeiro": { problems: [{ name: "OLP: line-protection 1/5/1 - ANEL.FIBRA.RUA.SENT.PNZ - Rota da Line 2 em loss ou > threshold", severity: 4 }] } });
    expect(a).toMatchObject({ brand: "Datacom", site: "juazeiro", channel: "Line 2" });
  });
  it("inclui ECI e Parks e ignora switches", () => {
    const r = padtecAttenuation({ "eci-irece": { problems: [{ name: "OSC Rx power low", severity: 3 }] }, "parks-x": { problems: [{ name: "Potência baixa", severity: 2 }] }, "sw-a": { problems: [{ name: "Rx power low", severity: 4 }] } });
    expect(r.map((x) => x.brand).sort()).toEqual(["ECI", "Parks"]);
  });
});
