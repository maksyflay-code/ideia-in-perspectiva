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
    expect(result.samples["50"]).toMatchObject({ rx: -12.4, threshold: -20, rxItemId: "9000", historyType: 0, host: "sw-capimgrosso" });
    expect(result.byLink["50"]?.state).toBe("up");
  });
});
