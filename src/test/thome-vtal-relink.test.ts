import { describe, expect, it } from "vitest";
import { planThomeVtalRelink, type DciLiveItem } from "@/lib/thome-vtal-relink";

const pops = [{ id: 1, name: "dci-datacom-thome" }, { id: 2, name: "dci-datacom-vtal1" }];
const link = { id: 8, from_pop: 1, to_pop: 2, zabbix_host: "dci-datacom-thome", zabbix_item: "999", monitor_kind: "interface" as const };
const item = (itemid: string, host: string, destination: string): DciLiveItem => ({
  itemid, name: `OSC: osc-1/1/2 - ${destination} - Estado operacional`, key_: "dwdmDMOS.osc.operStatus[1,1,2]",
  lastvalue: "2", lastclock: "1800000000", status: "0", state: "0", hosts: [{ host }],
});
const items = [item("194280", "dci-datacom-thome", "VTAL"), item("194281", "dci-datacom-vtal1", "THOME")];

describe("Religar Thomé × Vtal", () => {
  it("encontra os dois OSC confirmados e prepara o par na ordem dos hosts", () => {
    const row = planThomeVtalRelink(pops, [link], items);
    expect(row).toMatchObject({ state: "ready", linkId: 8 });
    expect(row.items.map((i) => [i.host, i.itemid])).toEqual([["dci-datacom-thome", "194280"], ["dci-datacom-vtal1", "194281"]]);
  });

  it("repetição não altera o trecho já religado", () => {
    const row = planThomeVtalRelink(pops, [{ ...link, zabbix_host: "dci-datacom-thome,dci-datacom-vtal1", zabbix_item: "194280,194281", monitor_kind: "dci_osc_pair" }], items);
    expect(row.state).toBe("current");
  });

  it("diz quais pontos parecidos já existem no mapa quando falta uma ponta", () => {
    const row = planThomeVtalRelink([{ id: 5, name: "Thomé" }, { id: 6, name: "dci-datacom-vtal" }], [link], items);
    expect(row.state).toBe("blocked");
    expect(row.reason).toContain("dci-datacom-thome: Thomé (pop 5)");
    expect(row.reason).toContain("dci-datacom-vtal1: dci-datacom-vtal (pop 6)");
  });

  it("não escolhe item ambíguo, destino errado ou outro tipo de monitoramento", () => {
    expect(planThomeVtalRelink(pops, [link], [items[0]!, items[1]!, item("194282", "dci-datacom-thome", "VTAL")]).state).toBe("blocked");
    expect(planThomeVtalRelink(pops, [link], [item("1", "dci-datacom-thome", "ELETRONET"), items[1]!]).state).toBe("blocked");
    expect(planThomeVtalRelink(pops, [{ ...link, monitor_kind: "olp_power" }], items).state).toBe("blocked");
  });
});
