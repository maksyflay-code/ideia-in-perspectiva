import { describe, expect, it } from "vitest";
import { isSantaLuziaPafLink, santaLuziaPafRepair } from "@/lib/santaluzia-repair";
import type { InterfaceItem } from "@/lib/link-status";
import type { Link } from "@/lib/network.types";

const now = 1_800_000_000_000;
const clock = String(now / 1000 - 60);
const osc = (v: string, c = clock): InterfaceItem => ({ itemid: "194280", key_: "dwdmDMOS.osc.operStatus[1,1,2]", lastvalue: v, lastclock: c, status: "0", state: "0", hosts: [{ host: "dci-datacom-santaluzia" }] });
const line = (v: string, c = clock): InterfaceItem => ({ itemid: "194276", key_: "dwdmDMOS.osc.rxPower[1,1,2]", lastvalue: v, lastclock: c, status: "0", state: "0", hosts: [{ host: "dci-datacom-santaluzia" }] });
const tm = (id: string, card: string, v: string): InterfaceItem => ({ itemid: id, key_: `cardPart2702_alarmLossLine1.[${card}]`, lastvalue: v, lastclock: clock, status: "0", state: "0", hosts: [{ host: "Padtec - Servidor" }] });

describe("Responsável pelo reparo Santa Luzia × Paulo Afonso", () => {
  it("DCI Datacom de Santa Luzia alarmado junto com o TM800 → Tely", () => {
    expect(santaLuziaPafRepair([osc("2"), tm("176366", "1302", "1"), tm("176790", "1312", "0")], now)).toBe("Reparo Tely");
  });
  it("apenas o TM800 alarmado, DCI ativo → Brisanet", () => {
    expect(santaLuziaPafRepair([osc("1"), line("-26.02"), tm("176366", "1302", "1"), tm("176790", "1312", "0")], now)).toBe("Reparo Brisanet");
    expect(santaLuziaPafRepair([osc("1"), line("-26.02"), tm("176366", "1302", "0"), tm("176790", "1312", "1")], now)).toBe("Reparo Brisanet");
  });
  it("sem alarmes não indica responsável", () => {
    expect(santaLuziaPafRepair([osc("1"), line("-26.02"), tm("176366", "1302", "0"), tm("176790", "1312", "0")], now)).toBeNull();
  });
  it("DCI sem leitura válida nunca vira Brisanet", () => {
    expect(santaLuziaPafRepair([tm("176366", "1302", "1")], now)).toBeNull();
    expect(santaLuziaPafRepair([osc("1", String(now / 1000 - 900)), tm("176366", "1302", "1")], now)).toBeNull();
  });
  it("TM800 e Rx do DCI sem luz, mesmo com OSC ativo → Tely", () => {
    expect(santaLuziaPafRepair([osc("1"), line("-40"), tm("176366", "1302", "1")], now)).toBe("Reparo Tely");
  });
  it("Rx do DCI sem leitura válida não vira Brisanet", () => {
    expect(santaLuziaPafRepair([osc("1"), tm("176366", "1302", "1")], now)).toBeNull();
    expect(santaLuziaPafRepair([osc("1"), line("-26.02", String(now / 1000 - 900)), tm("176366", "1302", "1")], now)).toBeNull();
  });
  it("mapa de valores do Zabbix manda sobre o número no estado do OSC", () => {
    const downByMap: InterfaceItem = { ...osc("1"), valuemap: { mappings: [{ value: "1", newvalue: "down" }] } };
    expect(santaLuziaPafRepair([downByMap, line("-26.02"), tm("176366", "1302", "1")], now)).toBe("Reparo Tely");
  });
  it("reconhece só os trechos Santa Luzia × Paulo Afonso", () => {
    const pops = [{ id: 1, name: "padtec-santa-luzia" }, { id: 2, name: "padtec-paf" }, { id: 3, name: "sw-santaluzia" }, { id: 4, name: "sw-paf" }, { id: 5, name: "sw-mossoro" }, { id: 6, name: "dci-datacom-santaluzia" }];
    const link = (a: number, b: number) => ({ id: 1, from_pop: a, to_pop: b, distance_km: 0, zabbix_host: "", zabbix_item: "" }) as Link;
    expect(isSantaLuziaPafLink(link(1, 2), pops)).toBe(true);
    expect(isSantaLuziaPafLink(link(4, 3), pops)).toBe(true);
    expect(isSantaLuziaPafLink(link(3, 5), pops)).toBe(false);
    expect(isSantaLuziaPafLink(link(6, 2), pops)).toBe(false);
  });
});
