import { afterEach, describe, expect, it, vi } from "vitest";
import { opticalLineKeys } from "@/lib/optical-status";
import type { Link } from "@/lib/network.types";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules(); });
describe("Live Zabbix Padtec alarm lookup", () => {
  async function run(failOptical = false) {
    vi.stubEnv("ZABBIX_URL", "https://zabbix.test");
    vi.stubEnv("ZABBIX_USER", "test-user");
    vi.stubEnv("ZABBIX_PASSWORD", "test-password");
    const clock = String(Math.floor(Date.now() / 1000));
    const padtec: Link = { id: 1, from_pop: 1, to_pop: 2, distance_km: 0, monitor_kind: "padtec_loss", optical_down_value: "1", zabbix_host: "Padtec - Servidor", zabbix_item: "176366" };
    const sw: Link = { id: 2, from_pop: 3, to_pop: 4, distance_km: 0, zabbix_host: "sw-a", zabbix_item: "9" };
    const dci: Link = { id: 3, from_pop: 5, to_pop: 6, distance_km: 0, monitor_kind: "dci_osc_pair", zabbix_host: "dci-datacom-thome,dci-datacom-vtal1", zabbix_item: "194280,194281" };
    const base = { status: "0", state: "0", lastclock: clock, lastvalue: "0", hosts: [{ host: "Padtec - Servidor" }] };
    const lineItems = ["cardPart2702_alarmLossLine1.[1302]", "cardPart2702_alarmLossLine1.[1312]"].flatMap((k) => opticalLineKeys(k).map((key_, n) => ({ ...base, key_, itemid: key_, lastvalue: k.includes("1312") && n === 1 ? "1" : "0", valuemap: { mappings: [{ value: "1", newvalue: "active alarm" }, { value: "0", newvalue: "no alarm" }] } })));
    const fetchMock = vi.fn(async (_url: unknown, init: RequestInit) => {
      const { method, params } = JSON.parse(String(init.body));
      let result: unknown = [];
      if (method === "user.login") result = "test-token";
      if (method === "item.get" && params.itemids) result = [
        { ...base, itemid: "176366", key_: "cardPart2702_alarmLossLine1.[1302]" },
        { ...base, itemid: "9", key_: "net.if.status[ifOperStatus.1]", hosts: [{ host: "sw-a" }], lastvalue: "1" },
        { ...base, itemid: "194280", key_: "dwdmDMOS.osc.operStatus[1,1,2]", hosts: [{ host: "dci-datacom-thome" }], lastvalue: "2" },
        { ...base, itemid: "194281", key_: "dwdmDMOS.osc.operStatus[1,1,2]", hosts: [{ host: "dci-datacom-vtal1" }], lastvalue: "1" },
      ];
      if (method === "item.get" && params.filter) {
        if (failOptical) throw new Error("unavailable");
        result = lineItems;
      }
      return new Response(JSON.stringify({ result }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const { getStatus } = await import("@/server/zabbix.server");
    return getStatus([], [padtec, sw, dci]);
  }
  it("retains the previous Loss-only state even when another Line has a Sync alarm", async () => {
    const status = await run();
    expect(status.byLink?.["1"]).toMatchObject({ state: "up" });
    expect(status.byLink?.["2"]?.state).toBe("up");
    expect(status.byLink?.["3"]).toMatchObject({ state: "down" });
  });
  it("does not require sibling readings to keep a healthy Loss-monitored line active", async () => {
    const status = await run(true);
    expect(status.byLink?.["1"]?.state).toBe("up");
    expect(status.byLink?.["2"]?.state).toBe("up");
  });
});