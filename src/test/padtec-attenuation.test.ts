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
