import { describe, expect, it } from "vitest";
import { planEciRelink, type EciLiveItem } from "../lib/eci-relink";
import { interfaceStatus } from "../lib/link-status";

const pops = [{ id: 1, name: "eci-cafarnaum" }, { id: 2, name: "eci-bonito" }];
const link = { id: 7, from_pop: 2, to_pop: 1, zabbix_host: "eci-cafarnaum", zabbix_item: "99713", monitor_kind: "interface" };
const map = { mappings: [{ value: "1", newvalue: "up" }, { value: "2", newvalue: "down" }] };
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
    const live = { itemid: "190300", key_: "dwdmECI.osc.operStatus[u0,0]", lastvalue: "2", lastclock: String(now / 1000), status: "0", state: "0", hosts: [{ host: "eci-cafarnaum" }] };
    expect(interfaceStatus(live, "eci-cafarnaum", now).state).toBe("down");
  });

  it("mantém o trecho cujo item salvo ainda existe", () => {
    const saved = item({ itemid: "99713", key_: "ifOperStatus.[12]", name: "OSC: Interface osc100-u0/0 - Operation status" });
    expect(row([saved, item()]).state).toBe("current");
  });

  it("não religa sem prova de que 1 é ativa e 2 é caída", () => {
    expect(row([item({ valuemap: [] })])).toMatchObject({ state: "blocked", reason: "O Zabbix não informa que 1 = ativa e 2 = caída neste item" });
    expect(row([item({ valuemap: { mappings: [{ value: "1", newvalue: "down" }, { value: "2", newvalue: "up" }] } })]).state).toBe("blocked");
  });

  it("não escolhe entre dois itens nem usa o de outra porta ou de outro equipamento", () => {
    expect(row([item(), item({ itemid: "190301" })]).state).toBe("blocked");
    expect(row([item({ key_: "dwdmECI.osc.operStatus[u3,0]", name: "OSC: osc-3/0 - Estado operacional" })]).state).toBe("blocked");
    expect(row([item({ hosts: [{ host: "eci-bonito" }] })]).state).toBe("blocked");
  });

  it("sem item correspondente lista o que o equipamento tem de OSC", () => {
    const other = item({ name: "OSC: osc-0/0 - Rx power", key_: "dwdmECI.osc.rxPower[u0,0]" });
    expect(row([other])).toMatchObject({ state: "blocked", seen: ["OSC: osc-0/0 - Rx power (dwdmECI.osc.rxPower[u0,0])"] });
  });

  it("preserva ligação com outro tipo de monitoramento", () => {
    expect(row([item()], { ...link, monitor_kind: "olp_power" }).state).toBe("blocked");
  });
});
