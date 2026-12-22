import { afterEach, describe, expect, it, vi } from "vitest";
import type { Link } from "@/lib/network.types";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("Histórico óptico do trecho", () => {
  it("associa Capim Grosso × Mairi ao item Rx da porta cadastrada", async () => {
    vi.stubEnv("ZABBIX_URL", "https://zabbix.test");
    vi.stubEnv("ZABBIX_USER", "test-user");
    vi.stubEnv("ZABBIX_PASSWORD", "test-password");
    const clock = String(Math.floor(Date.now() / 1000));
    const fetchMock = vi.fn(async (_url: unknown, init: RequestInit) => {
      const { method, params } = JSON.parse(String(init.body));
      let result: unknown = [];
      if (method === "user.login") result = "test-token";
      if (method === "item.get" && params.itemids) result = [{
        itemid: "94500", hostid: "100", name: "Interface MAIRI1-3: Operational status", hosts: [{ host: "sw-capimgrosso" }],
      }];
      if (method === "item.get" && params.hostids) result = [
        { itemid: "9000", hostid: "100", name: "Interface MAIRI1-3: Lane Rx Power", key_: "laneRxPower[1]", lastvalue: "-12.4", lastclock: clock, value_type: "0" },
        { itemid: "9001", hostid: "100", name: "Interface MAIRI1-3: Optical module rx signal low", key_: "optMdlRxSignalLow[1]", lastvalue: "-20", lastclock: clock, value_type: "0" },
      ];
      return new Response(JSON.stringify({ result }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const link: Link = { id: 50, from_pop: 1, to_pop: 2, distance_km: 40, zabbix_host: "sw-capimgrosso", zabbix_item: "94500", monitor_kind: "interface" };
    const { getAttenuation } = await import("@/server/zabbix.server");
    const result = await getAttenuation([link]);
    expect(result.samples["50"]).toHaveLength(1);
    expect(result.samples["50"]?.[0]).toMatchObject({ rx: -12.4, threshold: -20, rxItemId: "9000", historyType: 0, host: "sw-capimgrosso" });
    expect(result.byLink["50"]?.state).toBe("up");
  });

  it("lê o Rx de MAIRI1, MAIRI2 e MAIRI3 e mantém a pior condição do grupo", async () => {
    vi.stubEnv("ZABBIX_URL", "https://zabbix.test");
    vi.stubEnv("ZABBIX_USER", "test-user");
    vi.stubEnv("ZABBIX_PASSWORD", "test-password");
    const clock = String(Math.floor(Date.now() / 1000));
    const names = ["MAIRI1", "MAIRI2", "MAIRI3"];
    const fetchMock = vi.fn(async (_url: unknown, init: RequestInit) => {
      const { method, params } = JSON.parse(String(init.body));
      let result: unknown = [];
      if (method === "user.login") result = "test-token";
      if (method === "item.get" && params.itemids) result = names.map((name, index) => ({
        itemid: String(94500 + index), hostid: "100", name: `Interface ${name}: Operational status`, hosts: [{ host: "sw-capimgrosso" }],
      }));
      if (method === "item.get" && params.hostids) result = names.flatMap((name, index) => [
        { itemid: String(9000 + index), hostid: "100", name: `Interface ${name}: Lane Rx Power`, key_: `laneRxPower[${index}]`, lastvalue: String(-12 - index * 5), lastclock: clock, value_type: "0" },
        { itemid: String(9100 + index), hostid: "100", name: `Interface ${name}: Optical module rx signal low`, key_: `optMdlRxSignalLow[${index}]`, lastvalue: "-20", lastclock: clock, value_type: "0" },
      ]);
      return new Response(JSON.stringify({ result }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const link: Link = { id: 50, from_pop: 1, to_pop: 2, distance_km: 40, zabbix_host: "sw-capimgrosso", zabbix_item: "94500,94501,94502", monitor_kind: "interface_group" };
    const { getAttenuation } = await import("@/server/zabbix.server");
    const result = await getAttenuation([link]);
    expect(result.samples["50"]?.map((item) => item.port)).toEqual(["Interface MAIRI1", "Interface MAIRI2", "Interface MAIRI3"]);
    expect(result.samples["50"]?.map((item) => item.rx)).toEqual([-12, -17, -22]);
    expect(result.low.map((item) => item.port)).toEqual(["Interface MAIRI2", "Interface MAIRI3"]);
    expect(result.byLink["50"]?.state).toBe("degraded");
  });

  it("LAG-MAIRI usa só as portas físicas confirmadas para ler o sinal", async () => {
    vi.stubEnv("ZABBIX_URL", "https://zabbix.test");
    vi.stubEnv("ZABBIX_USER", "test-user");
    vi.stubEnv("ZABBIX_PASSWORD", "test-password");
    const clock = String(Math.floor(Date.now() / 1000));
    const fetchMock = vi.fn(async (_url: unknown, init: RequestInit) => {
      const { method, params } = JSON.parse(String(init.body));
      let result: unknown = [];
      if (method === "user.login") result = "test-token";
      if (method === "item.get" && params.itemids) result = [{
        itemid: "94515", hostid: "100", name: "Interface lag-1 - LAG-MAIRI: Operational status", hosts: [{ host: "sw-capimgrosso" }],
      }];
      if (method === "item.get" && params.hostids) result = [
        { itemid: "94748", hostid: "100", name: "Interface ten-gigabit-ethernet-1/1/1 - MAIRI1: Optical module rx power", key_: "laneRxPower.[1]", lastvalue: "-19.1", lastclock: clock, value_type: "0" },
        { itemid: "94800", hostid: "100", name: "Interface ten-gigabit-ethernet-1/1/1 - MAIRI1: Optical module rx power threshold", key_: "optMdlRxSignalLow.[1]", lastvalue: "-26", lastclock: clock, value_type: "0" },
        { itemid: "94751", hostid: "100", name: "Interface ten-gigabit-ethernet-1/1/5 - VILACARDOSO-CABO-NOVO: Optical module rx power", key_: "laneRxPower.[5]", lastvalue: "-15.2", lastclock: clock, value_type: "0" },
        { itemid: "94801", hostid: "100", name: "Interface ten-gigabit-ethernet-1/1/5 - VILACARDOSO-CABO-NOVO: Optical module rx power threshold", key_: "optMdlRxSignalLow.[5]", lastvalue: "-26", lastclock: clock, value_type: "0" },
      ];
      return new Response(JSON.stringify({ result }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const link: Link = { id: 9, from_pop: 1, to_pop: 2, distance_km: 40, zabbix_host: "sw-capimgrosso", zabbix_item: "94515", monitor_kind: "interface", rx_items: "94748" };
    const { getAttenuation } = await import("@/server/zabbix.server");
    const result = await getAttenuation([link]);
    expect(result.samples["9"]).toHaveLength(1);
    expect(result.samples["9"]?.[0]).toMatchObject({ rx: -19.1, threshold: -26, rxItemId: "94748", host: "sw-capimgrosso", port: "Interface ten-gigabit-ethernet-1/1/1 - MAIRI1" });
  });

  it("Padtec usa o Pin da mesma placa e Line e mantém o item com leitura 0 só para o histórico", async () => {
    vi.stubEnv("ZABBIX_URL", "https://zabbix.test");
    vi.stubEnv("ZABBIX_USER", "test-user");
    vi.stubEnv("ZABBIX_PASSWORD", "test-password");
    const fetchMock = vi.fn(async (_url: unknown, init: RequestInit) => {
      const { method, params } = JSON.parse(String(init.body));
      let result: unknown = [];
      if (method === "user.login") result = "test-token";
      if (method === "item.get" && params.itemids) result = [
        { itemid: "141616", hostid: "10954", key_: "cardPart2702_alarmLossLine1.[1320]", hosts: [{ host: "Padtec - Servidor" }] },
        { itemid: "162225", hostid: "10954", key_: "cardPart2762_alarmLossLine1.[755]", hosts: [{ host: "Padtec - Servidor" }] },
      ];
      if (method === "item.get" && params.hostids) result = [
        { itemid: "500", hostid: "10954", name: "POP: PICOS - TM800G-LT#1320 - Pin (Line 1)", key_: "cardPart2702_pinLine1.[1320]", lastvalue: "-8.4", lastclock: "2000", value_type: "0" },
        { itemid: "501", hostid: "10954", name: "POP: PICOS - TM800G-LT#1320 - Pin (Line 2)", key_: "cardPart2702_pinLine2.[1320]", lastvalue: "-3", lastclock: "2000", value_type: "0" },
        { itemid: "502", hostid: "10954", name: "POP: JUAZEIRO DO NORTE - TMD400G-SD#755 - Pin (Line 1)", key_: "cardPart2762_PinLine1.[755]", lastvalue: "0", lastclock: "2000", value_type: "0" },
      ];
      return new Response(JSON.stringify({ result }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const base = { from_pop: 1, to_pop: 2, distance_km: 0, zabbix_host: "Padtec - Servidor", monitor_kind: "padtec_loss" as const, optical_down_value: "1" };
    const { getPadtecPin } = await import("@/server/zabbix.server");
    const result = await getPadtecPin([{ ...base, id: 206, zabbix_item: "141616" }, { ...base, id: 198, zabbix_item: "162225" }]);
    expect(result["206"]).toEqual([{ rx: -8.4, threshold: 0, clock: 2000, rxItemId: "500", historyType: 0, host: "Padtec - Servidor", port: "POP: PICOS - TM800G-LT#1320 - Pin (Line 1)" }]);
    expect(result["198"]).toEqual([{ rx: 0, threshold: 0, clock: 2000, rxItemId: "502", historyType: 0, host: "Padtec - Servidor", port: "POP: JUAZEIRO DO NORTE - TMD400G-SD#755 - Pin (Line 1)", hasReading: false }]);
  });
  it("SPVL usa o Pin do mesmo cartão e SFP de cada ponta, sem mostrar -40 como leitura", async () => {
    vi.stubEnv("ZABBIX_URL", "https://zabbix.test");
    vi.stubEnv("ZABBIX_USER", "test-user");
    vi.stubEnv("ZABBIX_PASSWORD", "test-password");
    const fetchMock = vi.fn(async (_url: unknown, init: RequestInit) => {
      const { method, params } = JSON.parse(String(init.body));
      let result: unknown = [];
      if (method === "user.login") result = "test-token";
      if (method === "item.get" && params.itemids) result = [
        { itemid: "141497", hostid: "10954", key_: "cardPart2378_alarmDownSFP1.[5422]", hosts: [{ host: "Padtec - Servidor" }] },
        { itemid: "141473", hostid: "10954", key_: "cardPart2378_alarmDownSFP2.[5415]", hosts: [{ host: "Padtec - Servidor" }] },
        { itemid: "170310", hostid: "10954", key_: "cardPart2378_alarmSpvlTimeout.[5422]", hosts: [{ host: "Padtec - Servidor" }] },
      ];
      if (method === "item.get" && params.hostids) result = [
        { itemid: "700", hostid: "10954", name: "POP: PINHOES - SPVL-HB#5422 - Pin (SFP 1)", key_: "cardPart2378_PinSFP1.[5422]", lastvalue: "-18.36", lastclock: "2000", value_type: "0" },
        { itemid: "701", hostid: "10954", name: "POP: PINHOES - SPVL-HB#5422 - Pin (SFP 2)", key_: "cardPart2378_PinSFP2.[5422]", lastvalue: "-23.98", lastclock: "2000", value_type: "0" },
        { itemid: "702", hostid: "10954", name: "POP: UAUA - SPVL-HB#5415 - Pin (SFP 2)", key_: "cardPart2378_PinSFP2.[5415]", lastvalue: "-40", lastclock: "2000", value_type: "0" },
      ];
      return new Response(JSON.stringify({ result }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const { getPadtecPin } = await import("@/server/zabbix.server");
    const result = await getPadtecPin([{ id: 300, from_pop: 1, to_pop: 2, distance_km: 0, zabbix_host: "Padtec - Servidor", monitor_kind: "padtec_spvl", zabbix_item: "141497, 141473, 170310" }]);
    expect(result["300"]).toEqual([
      { rx: -18.36, threshold: 0, clock: 2000, rxItemId: "700", historyType: 0, host: "Padtec - Servidor", port: "POP: PINHOES - SPVL-HB#5422 - Pin (SFP 1)" },
      { rx: -40, threshold: 0, clock: 2000, rxItemId: "702", historyType: 0, host: "Padtec - Servidor", port: "POP: UAUA - SPVL-HB#5415 - Pin (SFP 2)", hasReading: false },
    ]);
  });
  it("ECI usa o Rx da mesma porta OSC e o OLP Datacom a potência de entrada de cada rota", async () => {
    vi.stubEnv("ZABBIX_URL", "https://zabbix.test");
    vi.stubEnv("ZABBIX_USER", "test-user");
    vi.stubEnv("ZABBIX_PASSWORD", "test-password");
    const item = (itemid: string, hostid: string, host: string, name: string, key_: string, lastvalue: string) =>
      ({ itemid, hostid, name, key_, lastvalue, lastclock: "2000", value_type: "0", hosts: [{ host }] });
    const fetchMock = vi.fn(async (_url: unknown, init: RequestInit) => {
      const { method, params } = JSON.parse(String(init.body));
      let result: unknown = [];
      if (method === "user.login") result = "test-token";
      if (method === "item.get" && params.itemids) result = [
        { ...item("169620", "1", "eci-irece", "OSC: Interface osc100-u1/0 - Operation status", "ifOperStatus.[356]", "1"), value_type: "3" },
        { ...item("94500", "2", "sw-capimgrosso", "Interface MAIRI1: Operational status", "net.if.status[ifOperStatus.5]", "1"), value_type: "3" },
        item("161759", "3", "dci-datacom-brdigital", "OLP: Input power line 1", "dmos.olp1.inputPowerLine1.[521273345]", "-8.03"),
        item("161757", "3", "dci-datacom-brdigital", "OLP: Power threshold line 1", "dmos.olp1.powerThresholdLine1.[521273345]", "-40"),
        item("161760", "3", "dci-datacom-brdigital", "OLP: Input power line 2", "dmos.olp1.inputPowerLine2.[521273345]", "-7.05"),
        item("161758", "3", "dci-datacom-brdigital", "OLP: Power threshold line 2", "dmos.olp1.powerThresholdLine2.[521273345]", "-40"),
      ];
      if (method === "item.get" && params.hostids) {
        expect(params.hostids).toEqual(["1"]);
        result = [
          item("169621", "1", "eci-irece", "OSC: Interface osc100-u1/0 - Rx Power", "apolloTrRxPower.[356]", "-20"),
          item("169999", "1", "eci-irece", "OSC: Interface osc100-u0/0 - Rx Power", "apolloTrRxPower.[16]", "-18.6"),
        ];
      }
      return new Response(JSON.stringify({ result }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const base = { from_pop: 1, to_pop: 2, distance_km: 0 };
    const { getDwdmRx } = await import("@/server/zabbix.server");
    const result = await getDwdmRx([
      { ...base, id: 1, zabbix_host: "eci-irece", zabbix_item: "169620", monitor_kind: "interface" },
      { ...base, id: 2, zabbix_host: "sw-capimgrosso", zabbix_item: "94500", monitor_kind: "interface" },
      { ...base, id: 3, zabbix_host: "dci-datacom-brdigital", zabbix_item: "161759,161757,161760,161758", monitor_kind: "olp_power" },
    ]);
    expect(result["1"]).toEqual([{ rx: -20, threshold: 0, clock: 2000, rxItemId: "169621", historyType: 0, host: "eci-irece", port: "OSC: Interface osc100-u1/0 - Rx Power" }]);
    expect(result["2"]).toBeUndefined();
    expect(result["3"]?.map((s) => [s.rxItemId, s.rx, s.threshold])).toEqual([["161759", -8.03, -40], ["161760", -7.05, -40]]);
  });
});

describe("Sinal das duas pontas do trecho", () => {
  it("inclui o Rx de sw-satirodias ao lado do de sw-pataiba, sem mudar o estado da linha", async () => {
    vi.stubEnv("ZABBIX_URL", "https://zabbix.test");
    vi.stubEnv("ZABBIX_USER", "test-user");
    vi.stubEnv("ZABBIX_PASSWORD", "test-password");
    const clock = String(Math.floor(Date.now() / 1000));
    const port = (itemid: string, hostid: string, label: string, rx: string) => [
      { itemid, hostid, name: `Interface ten-gigabit-ethernet-1/1/5 - ${label}: Optical module rx power`, key_: `laneRxPower[${itemid}]`, lastvalue: rx, lastclock: clock, value_type: "0" },
      { itemid: itemid + "9", hostid, name: `Interface ten-gigabit-ethernet-1/1/5 - ${label}: Optical module rx power threshold`, key_: `optMdlRxSignalLow[${itemid}]`, lastvalue: "-26.02", lastclock: clock, value_type: "0" },
    ];
    const fetchMock = vi.fn(async (_url: unknown, init: RequestInit) => {
      const { method, params } = JSON.parse(String(init.body));
      let result: unknown = [];
      if (method === "user.login") result = "test-token";
      if (method === "host.get") result = [{ hostid: "100", host: "sw-pataiba" }, { hostid: "200", host: "sw-satirodias" }];
      if (method === "item.get" && params.itemids) result = [{
        itemid: "500", hostid: "100", name: "Interface ten-gigabit-ethernet-1/1/5 - SATIRODIAS1: Operational status", hosts: [{ host: "sw-pataiba" }],
      }];
      // The far port sits at the limit: it must not change the color of the line.
      if (method === "item.get" && params.hostids) result = [...port("900", "100", "SATIRODIAS1", "-11.12"), ...port("901", "200", "PATAIBA1", "-26.5")];
      return new Response(JSON.stringify({ result }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const link: Link = { id: 70, from_pop: 1, to_pop: 2, distance_km: 30, zabbix_host: "sw-pataiba", zabbix_item: "500", monitor_kind: "interface" };
    const { getAttenuation } = await import("@/server/zabbix.server");
    const result = await getAttenuation([link], [{ id: 1, name: "sw-pataiba" }, { id: 2, name: "sw-satirodias" }]);
    expect(result.samples["70"]?.map((s) => [s.host, s.rx, s.rxItemId])).toEqual([["sw-pataiba", -11.12, "900"], ["sw-satirodias", -26.5, "901"]]);
    expect(result.byLink["70"]?.state).toBe("up");
    expect(result.low).toEqual([]);
  });
});
