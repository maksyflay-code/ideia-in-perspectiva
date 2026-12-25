import { describe, expect, it } from "vitest";
import { linkRepairNote, vivoRepair } from "@/lib/vivo-repair";
import type { Link } from "@/lib/network.types";

const pops = [{ id: 1, name: "sw-fsa1" }, { id: 2, name: "sw-vtal" }, { id: 3, name: "sw-telxius1" },
  { id: 4, name: "padtec-fsa" }, { id: 5, name: "padtec-telxius" }, { id: 6, name: "padtec-candeias" }];
const link: Link = { id: 10, from_pop: 1, to_pop: 2, distance_km: 42, zabbix_host: "sw-vtal", zabbix_item: "1", notes: "Line 1 · Reparo Voanet" };
const item = (name: string, host = "sw-vtal", itemid = "1") => ({ itemid, name, hosts: [{ host }], key_: "net.if.status[ifOperStatus.1]", lastvalue: "2", lastclock: "1", status: "0", state: "0" });

describe("Responsável do caminho via Vivo", () => {
  it.each([2, 3])("corrige o cabo via Vivo de Feira ao ponto %s nos dois sentidos", (other) => {
    const target = { ...link, to_pop: other };
    expect(vivoRepair(target, pops, [item("Interface lag-6 - LAG-FSA-VIA-VIVO: Operational status")])).toBe("Reparo Tely");
    expect(vivoRepair({ ...target, from_pop: other, to_pop: 1 }, pops, [item("Interface lag-6 - LAG-FSA-VIA-VIVO: Operational status")])).toBe("Reparo Tely");
  });
  it("distingue cabos paralelos, preserva Voanet e não usa itens de outro monitor ou host", () => {
    const items = [item("LAG-FSA-VIA-VIVO"), item("LAG-TRANSITOS-VOANET", "sw-vtal", "2")];
    expect(vivoRepair(link, pops, items)).toBe("Reparo Tely");
    expect(vivoRepair({ ...link, id: 11, zabbix_item: "2" }, pops, items)).toBeUndefined();
    expect(vivoRepair(link, pops, [item("LAG-FSA-VIA-VIVO", "outro")])).toBeUndefined();
    expect(vivoRepair(link, pops, [])).toBeUndefined();
    expect(vivoRepair({ ...link, zabbix_item: "1,2" }, pops, items)).toBeUndefined();
  });
  it("identifica CH40 Tely apenas no monitor salvo de Telxius–FSA, não por alarmes de Line ou OSC", () => {
    const target = { ...link, from_pop: 4, to_pop: 5, zabbix_host: "Padtec - Servidor" };
    expect(vivoRepair(target, pops, [item("POP: TELXIUS - TM200G-HA#191 - CH40 <> FSA - TELY - Canal está down", target.zabbix_host)])).toBe("Reparo Tely");
    expect(vivoRepair(target, pops, [item("POP: FSA - TM200G-HA#186 - CH40 - VOANET <> LFS - TELY", target.zabbix_host)])).toBe("Reparo Tely");
    for (const name of ["Alarm Loss Line 1", "OSC1 está down", "CH48 VOANET", "CH40 VOANET"]) {
      expect(vivoRepair(target, pops, [item(name, target.zabbix_host)])).toBeUndefined();
    }
    expect(vivoRepair({ ...target, to_pop: 6 }, pops, [item("CH40 FSA TELY", target.zabbix_host)])).toBeUndefined();
  });
  it("substitui Voanet sem exibir dois responsáveis nem apagar observações", () => {
    expect(linkRepairNote(link, vivoRepair(link, pops, [item("LAG-FSA-VIA-VIVO")]))).toBe("Line 1 · Reparo Tely");
    expect(linkRepairNote(link)).toBe("Line 1 · Reparo Voanet");
    expect(linkRepairNote({ notes: "Reparo Tely" }, "Reparo Tely")).toBe("Reparo Tely");
    expect(linkRepairNote({ notes: "via Patos" }, "Reparo Brisanet")).toBe("via Patos · Reparo Brisanet");
  });
});