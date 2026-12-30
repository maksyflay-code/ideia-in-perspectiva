import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules(); });

describe("Rx dos OSC Datacom", () => {
  it("lê o Rx da Line 1 OLP de Jacobina sem pegar Line 2, outra placa ou outro host", async () => {
    vi.stubEnv("ZABBIX_URL", "https://zabbix.test");
    vi.stubEnv("ZABBIX_USER", "test-user");
    vi.stubEnv("ZABBIX_PASSWORD", "test-password");
    const host = "dci-datacom-jacobina";
    vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init: RequestInit) => {
      const { method, params } = JSON.parse(String(init.body));
      const result = method === "user.login" ? "test-token" : params.itemids ? [{ itemid: "194622", hostid: "1", hosts: [{ host }], key_: "dwdmDMOS.olp.line1SignalStatus[1,5,1]" }] : [
        { itemid: "194620", hostid: "1", name: "IRECE-CH31 - Potência de entrada da LINE 1", key_: "dwdmDMOS.olp.line1InputPower[1,5,1]", lastvalue: "-40", lastclock: "2000", value_type: "0" },
        { itemid: "194624", hostid: "1", key_: "dwdmDMOS.olp.line2InputPower[1,5,1]", lastvalue: "-1.78", lastclock: "2000", value_type: "0" },
        { itemid: "194619", hostid: "1", key_: "dwdmDMOS.olp.line1InputPower[1,4,1]", lastvalue: "-3.05", lastclock: "2000", value_type: "0" },
        { itemid: "193264", hostid: "2", key_: "dwdmDMOS.olp.line1InputPower[1,5,1]", lastvalue: "-10", lastclock: "2000", value_type: "0" },
      ];
      return new Response(JSON.stringify({ result }));
    }));
    const { getDwdmRx } = await import("@/server/zabbix.server");
    const result = await getDwdmRx([{ id: 1, from_pop: 1, to_pop: 2, distance_km: 0, monitor_kind: "interface", zabbix_host: host, zabbix_item: "194622" }]);
    expect(result["1"]?.map((s) => [s.rxItemId, s.rx, s.host])).toEqual([["194620", -40, host]]);
  });
  it("lê o Rx do OSC único salvo, sem usar referência, Tx ou porta vizinha", async () => {
    vi.stubEnv("ZABBIX_URL", "https://zabbix.test");
    vi.stubEnv("ZABBIX_USER", "test-user");
    vi.stubEnv("ZABBIX_PASSWORD", "test-password");
    const host = "dci-datacom-thome";
    const fetchMock = vi.fn(async (_url: unknown, init: RequestInit) => {
      const { method, params } = JSON.parse(String(init.body));
      let result: unknown = [];
      if (method === "user.login") result = "test-token";
      if (method === "item.get" && params.itemids) result = [{ itemid: "194699", hostid: "1", hosts: [{ host }], key_: "dwdmDMOS.osc.operStatus[1,1,2]" }];
      if (method === "item.get" && params.hostids) result = [
        { itemid: "194691", hostid: "1", name: "OSC: osc-1/1/2 - VTAL - Rx power", key_: "dwdmDMOS.osc.rxPower[1,1,2]", lastvalue: "-17.01", lastclock: "2000", value_type: "0" },
        { itemid: "194692", hostid: "1", name: "OSC: osc-1/1/3 - TELXIUS - Rx power", key_: "dwdmDMOS.osc.rxPower[1,1,3]", lastvalue: "-20.96", lastclock: "2000", value_type: "0" },
        { itemid: "194693", hostid: "1", key_: "dwdmDMOS.osc.rxPowerReference[1,1,2]", lastvalue: "-10", lastclock: "2000", value_type: "0" },
        { itemid: "194694", hostid: "1", key_: "dwdmDMOS.osc.txPower[1,1,2]", lastvalue: "2", lastclock: "2000", value_type: "0" },
      ];
      return new Response(JSON.stringify({ result }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const { getDwdmRx } = await import("@/server/zabbix.server");
    const base = { from_pop: 1, to_pop: 2, distance_km: 0, monitor_kind: "interface" as const, zabbix_item: "194699" };
    const result = await getDwdmRx([{ ...base, id: 1, zabbix_host: host }, { ...base, id: 2, zabbix_host: "dci-datacom-vtal1" }]);
    expect(result["1"]?.map((s) => [s.rxItemId, s.rx, s.host])).toEqual([["194691", -17.01, host]]);
    expect(result["2"]).toBeUndefined();
  });

  it("não atribui Rx ao lado errado quando os hosts do par foram invertidos", async () => {
    vi.stubEnv("ZABBIX_URL", "https://zabbix.test");
    vi.stubEnv("ZABBIX_USER", "test-user");
    vi.stubEnv("ZABBIX_PASSWORD", "test-password");
    vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init: RequestInit) => {
      const { method, params } = JSON.parse(String(init.body));
      const result = method === "user.login" ? "test-token" : params.itemids ? [
        { itemid: "1", hostid: "1", key_: "dwdmDMOS.osc.operStatus[1,1,2]", hosts: [{ host: "dci-datacom-vtal1" }] },
        { itemid: "2", hostid: "2", key_: "dwdmDMOS.osc.operStatus[1,1,2]", hosts: [{ host: "dci-datacom-thome" }] },
      ] : [
        { itemid: "11", hostid: "1", key_: "dwdmDMOS.osc.rxPower[1,1,2]", name: "Rx Vtal", lastvalue: "-20", lastclock: "2000", value_type: "0" },
        { itemid: "12", hostid: "2", key_: "dwdmDMOS.osc.rxPower[1,1,2]", name: "Rx Thomé", lastvalue: "-21", lastclock: "2000", value_type: "0" },
      ];
      return new Response(JSON.stringify({ result }));
    }));
    const { getDwdmRx } = await import("@/server/zabbix.server");
    const result = await getDwdmRx([{ id: 1, from_pop: 1, to_pop: 2, distance_km: 0, monitor_kind: "dci_osc_pair", zabbix_host: "dci-datacom-thome,dci-datacom-vtal1", zabbix_item: "1,2" }]);
    expect(result["1"]).toBeUndefined();
  });

  it("compara cada lado com o Rx da mesma unidade OSC", async () => {
    vi.stubEnv("ZABBIX_URL", "https://zabbix.test");
    vi.stubEnv("ZABBIX_USER", "test-user");
    vi.stubEnv("ZABBIX_PASSWORD", "test-password");
    const status = (itemid: string, hostid: string, host: string) => ({ itemid, hostid, name: "OSC: osc-1/1/2 - Estado operacional", key_: "dwdmDMOS.osc.operStatus[1,1,2]", lastvalue: "2", lastclock: "2000", value_type: "0", hosts: [{ host }] });
    const fetchMock = vi.fn(async (_url: unknown, init: RequestInit) => {
      const { method, params } = JSON.parse(String(init.body));
      let result: unknown = [];
      if (method === "user.login") result = "test-token";
      if (method === "item.get" && params.itemids) result = [status("194280", "1", "dci-datacom-thome"), status("194281", "2", "dci-datacom-vtal1")];
      if (method === "item.get" && params.hostids) result = [
        { itemid: "194276", hostid: "1", name: "OSC: osc-1/1/2 - Rx Power", key_: "dwdmDMOS.osc.rxPower[1,1,2]", lastvalue: "-20.1", lastclock: "2000", value_type: "0", hosts: [{ host: "dci-datacom-thome" }] },
        { itemid: "194277", hostid: "2", name: "OSC: osc-1/1/2 - Rx Power", key_: "dwdmDMOS.osc.rxPower[1,1,2]", lastvalue: "-21.2", lastclock: "2000", value_type: "0", hosts: [{ host: "dci-datacom-vtal1" }] },
      ];
      return new Response(JSON.stringify({ result }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const { getDwdmRx } = await import("@/server/zabbix.server");
    const result = await getDwdmRx([{ id: 1, from_pop: 1, to_pop: 2, distance_km: 0, monitor_kind: "dci_osc_pair", zabbix_host: "dci-datacom-thome,dci-datacom-vtal1", zabbix_item: "194280,194281" }]);
    expect(result["1"]?.map((sample) => [sample.rxItemId, sample.rx, sample.host])).toEqual([
      ["194276", -20.1, "dci-datacom-thome"], ["194277", -21.2, "dci-datacom-vtal1"],
    ]);
  });
});
