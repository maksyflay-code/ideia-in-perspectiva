import { describe, expect, it } from "vitest";
import { planEciRelink, type EciLiveItem } from "../lib/eci-relink";
import { interfaceStatus } from "../lib/link-status";
import { eciRxKey } from "../lib/optical-status";

const pops = [{ id: 1, name: "eci-cafarnaum" }, { id: 2, name: "eci-bonito" }];
const link = { id: 7, from_pop: 2, to_pop: 1, zabbix_host: "eci-cafarnaum", zabbix_item: "99713", monitor_kind: "interface" };
const map = { mappings: [{ value: "1", newvalue: "up" }, { value: "2", newvalue: "down" }] };
const zeroDown = { mappings: [{ value: "0", newvalue: "Down" }, { value: "1", newvalue: "Up" }] };
const item = (over: Partial<EciLiveItem> = {}): EciLiveItem => ({
  itemid: "190300", name: "OSC: osc-0/0 - Estado operacional", key_: "dwdmECI.osc.operStatus[u0,0]",
  lastvalue: "1", hosts: [{ host: "eci-cafarnaum" }], valuemap: map, ...over,
});
const row = (items: EciLiveItem[], l = link) => planEciRelink(pops, [l], items).find((r) => r.label === "eci-cafarnaum ↔ eci-bonito")!;

describe("religar trechos ECI", () => {
  it("troca o item extinto pelo único item de estado da mesma porta OSC", () => {
    expect(row([item()])).toMatchObject({ state: "ready", linkId: 7, item: { itemid: "190300" } });
  });

  it("o item novo é aceito pela leitura de estado do mapa", () => {
    const now = 1_800_000_000_000;
    const live = { itemid: "190300", key_: "dwdmECI.osc.operStatus[u0,0]", lastvalue: "0", lastclock: String(now / 1000), status: "0", state: "0", hosts: [{ host: "eci-cafarnaum" }], valuemap: zeroDown };
    expect(interfaceStatus(live, "eci-cafarnaum", now).state).toBe("down");
    expect(interfaceStatus({ ...live, lastvalue: "1" }, "eci-cafarnaum", now).state).toBe("up");
    // Sem o significado do Zabbix, nenhum valor do modelo novo vira falha nem normalidade.
    expect(interfaceStatus({ ...live, valuemap: [] }, "eci-cafarnaum", now).state).toBe("unknown");
    expect(interfaceStatus({ ...live, lastvalue: "1", valuemap: [] }, "eci-cafarnaum", now).state).toBe("unknown");
  });

  it("mantém o trecho cujo item salvo ainda existe", () => {
    const saved = item({ itemid: "99713", key_: "ifOperStatus.[12]", name: "OSC: Interface osc100-u0/0 - Operation status" });
    expect(row([saved, item()]).state).toBe("current");
  });

  it("não religa sem prova de que 1 é ativa e 2 é caída", () => {
    expect(row([item({ valuemap: [] })])).toMatchObject({ state: "blocked", reason: expect.stringContaining("O Zabbix não informa qual valor é porta ativa") });
    expect(row([item({ valuemap: { mappings: [{ value: "1", newvalue: "down" }, { value: "2", newvalue: "up" }] } })]).state).toBe("blocked");
  });

  it("não escolhe entre dois itens nem usa o de outra porta ou de outro equipamento", () => {
    expect(row([item(), item({ itemid: "190301" })]).state).toBe("blocked");
    expect(row([item({ key_: "dwdmECI.osc.operStatus[u3,0]", name: "OSC: osc-3/0 - Estado operacional" })]).state).toBe("blocked");
    expect(row([item({ hosts: [{ host: "eci-bonito" }] })]).state).toBe("blocked");
  });

  it("aceita o modelo novo em que 0 é caída, provado pelo significado do Zabbix", () => {
    expect(row([item({ valuemap: zeroDown })]).state).toBe("ready");
  });

  it("segue o destino escrito no nome do item quando a porta mudou", () => {
    const valente = [{ id: 1, name: "eci-valente" }, { id: 2, name: "eci-serrinha" }, { id: 3, name: "eci-cg" }, { id: 4, name: "eci-fsa" }];
    const links = [
      { id: 163, from_pop: 2, to_pop: 1, zabbix_host: "eci-valente", zabbix_item: "99478", monitor_kind: "interface" },
      { id: 164, from_pop: 1, to_pop: 3, zabbix_host: "eci-valente", zabbix_item: "180878", monitor_kind: "interface" },
      { id: 162, from_pop: 4, to_pop: 2, zabbix_host: "eci-serrinha", zabbix_item: "120896", monitor_kind: "interface" },
    ];
    const live = (itemid: string, host: string, unit: string, to: string) => item({
      itemid, hosts: [{ host }], valuemap: zeroDown,
      name: `OSC: osc100-u${unit}/0 - ${to} - Estado operacional`, key_: `dwdmECI.osc.operStatus[u${unit},0]`,
    });
    const rows = planEciRelink(valente, links, [
      live("190034", "eci-valente", "1", "SERRINHA"), live("190035", "eci-valente", "2", "CG"), live("190055", "eci-serrinha", "3", "VALENTE"),
    ]);
    const by = (label: string) => rows.find((r) => r.label === label);
    expect(by("eci-valente ↔ eci-serrinha")).toMatchObject({ state: "ready", item: { itemid: "190034" } });
    expect(by("eci-valente ↔ eci-cg")).toMatchObject({ state: "ready", item: { itemid: "190035" } });
    // A porta de Serrinha agora aponta para Valente: nada é ligado a Feira por coincidência de porta.
    expect(by("eci-serrinha ↔ eci-fsa")).toMatchObject({ state: "blocked", reason: "Nenhuma porta OSC deste equipamento aponta para eci-fsa" });
  });

  it("o Rx dos reparos vem da mesma porta OSC, nunca da referência nem da porta vizinha", () => {
    expect(eciRxKey("dwdmECI.osc.operStatus[u2,0]")).toBe("dwdmECI.osc.rxPower[u2,0]");
    expect(eciRxKey("dwdmECI.osc.rxPowerReference[u2,0]")).toBe("");
    expect(eciRxKey("ifOperStatus.[12]")).toBe("apolloTrRxPower.[12]");
  });

  it("sem item correspondente lista o que o equipamento tem de OSC", () => {
    const other = item({ name: "OSC: osc-0/0 - Rx power", key_: "dwdmECI.osc.rxPower[u0,0]" });
    expect(row([other])).toMatchObject({ state: "blocked", seen: ["OSC: osc-0/0 - Rx power (dwdmECI.osc.rxPower[u0,0])"] });
  });

  it("preserva ligação com outro tipo de monitoramento", () => {
    expect(row([item()], { ...link, monitor_kind: "olp_power" }).state).toBe("blocked");
  });
});
