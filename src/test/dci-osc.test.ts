import { describe, expect, it } from "vitest";
import { dciOscPairIds, dciOscPairStatus, dmosRxKey } from "@/lib/dci-osc";
import type { InterfaceItem } from "@/lib/link-status";

const now = 1_800_000_000_000;
const item = (itemid: string, host: string, lastvalue: string, overrides: Partial<InterfaceItem> = {}): InterfaceItem => ({
  itemid, key_: "dwdmDMOS.osc.operStatus[1,1,2]", lastvalue, lastclock: String(now / 1000 - 20),
  status: "0", state: "0", hosts: [{ host }], ...overrides,
});

describe("OSC Datacom das duas pontas", () => {
  it("qualquer OSC caído confirma a falha, inclusive quando o outro está ativo", () => {
    const items = [item("1", "dci-datacom-thome", "2"), item("2", "dci-datacom-vtal1", "1")];
    expect(dciOscPairStatus(items, ["dci-datacom-thome", "dci-datacom-vtal1"], now)).toEqual({ state: "down", message: "OSC caído em uma das pontas confirmadas" });
  });

  it("não confirma recuperação com uma ponta sem leitura ou no host errado", () => {
    const items = [item("1", "dci-datacom-thome", "1"), item("2", "dci-datacom-vtal1", "1", { lastclock: "1" })];
    expect(dciOscPairStatus(items, ["dci-datacom-thome", "dci-datacom-vtal1"], now).state).toBe("unknown");
    expect(dciOscPairStatus([items[0], { ...items[1]!, hosts: [{ host: "dci-datacom-outro" }] }], ["dci-datacom-thome", "dci-datacom-vtal1"], now).state).toBe("unknown");
  });

  it("só fica ativo com as duas leituras válidas e usa o Rx da mesma unidade", () => {
    expect(dciOscPairStatus([item("1", "dci-datacom-thome", "1"), item("2", "dci-datacom-vtal1", "1")], ["dci-datacom-thome", "dci-datacom-vtal1"], now).state).toBe("up");
    expect(dmosRxKey("dwdmDMOS.osc.operStatus[1,1,2]")).toBe("dwdmDMOS.osc.rxPower[1,1,2]");
    expect(dciOscPairIds("194280,194281")).toEqual(["194280", "194281"]);
    expect(dciOscPairIds("194280")).toBeNull();
  });
});
