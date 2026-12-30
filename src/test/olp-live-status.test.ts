import { afterEach, describe, expect, it, vi } from "vitest";
import type { Link } from "@/lib/network.types";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules(); });

describe("Estado OLP no modelo novo", () => {
  async function run(signal: string | null, wrongHost = false) {
    vi.stubEnv("ZABBIX_URL", "https://zabbix.test");
    vi.stubEnv("ZABBIX_USER", "test-user");
    vi.stubEnv("ZABBIX_PASSWORD", "test-password");
    const host = "dci-datacom-jacobina", clock = String(Math.floor(Date.now() / 1000));
    const common = { hosts: [{ host }], status: "0", state: "0", lastclock: clock };
    vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init: RequestInit) => {
      const { method, params } = JSON.parse(String(init.body));
      let result: unknown = [];
      if (method === "user.login") result = "test-token";
      if (method === "item.get" && params.itemids) result = [
        { ...common, itemid: "194620", key_: "dwdmDMOS.olp.line1InputPower[1,5,1]", lastvalue: "-40" },
        { ...common, itemid: "194628", key_: "dwdmDMOS.olp.line1SwitchingThreshold[1,5,1]", lastvalue: "-7" },
        { ...common, itemid: "194622", key_: "dwdmDMOS.olp.line1SignalStatus[1,5,1]", lastvalue: "2" },
        { ...common, itemid: "194626", key_: "dwdmDMOS.olp.line2SignalStatus[1,5,1]", lastvalue: "1" },
      ];
      if (method === "item.get" && params.filter?.key_ && signal !== null) result = [{ ...common, hosts: [{ host: wrongHost ? "dci-datacom-outro" : host }], itemid: "194622", key_: "dwdmDMOS.olp.line1SignalStatus[1,5,1]", lastvalue: signal }];
      return new Response(JSON.stringify({ result }));
    }));
    const base = { from_pop: 1, to_pop: 2, distance_km: 0, zabbix_host: host };
    const links: Link[] = [
      { ...base, id: 1, zabbix_item: "194620,194628", monitor_kind: "olp_power" },
      { ...base, id: 2, zabbix_item: "194622", monitor_kind: "interface" },
      { ...base, id: 3, zabbix_item: "194626", monitor_kind: "interface" },
    ];
    const { getStatus } = await import("@/server/zabbix.server");
    return getStatus([], links);
  }
  it("falha de sinal abre a Line 1 mas mantém a Line 2 ativa", async () => {
    const result = await run("2");
    expect(result.byLink?.["1"]?.state).toBe("down");
    expect(result.byLink?.["2"]?.state).toBe("down");
    expect(result.byLink?.["3"]?.state).toBe("up");
  });
  it("no cadastro de potência novo, sinal normal prevalece sobre nível abaixo do limiar", async () => expect((await run("1")).byLink?.["1"]?.state).toBe("up"));
  it.each([null, "-1"])("sem estado conclusivo %s nunca declara rompimento pela margem", async (value) => expect((await run(value)).byLink?.["1"]?.state).toBe("unknown"));
  it("não usa o estado de outra ponta", async () => expect((await run("2", true)).byLink?.["1"]?.state).toBe("unknown"));
});