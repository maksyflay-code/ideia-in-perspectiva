import { afterEach, describe, expect, it, vi } from "vitest";
import type { Link } from "@/lib/network.types";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules(); });
describe("Virtex na consulta real de estados do mapa", () => {
  it.each([true, false])("usa ping recente (%s) e estado das três LAGs sem alterar suas falhas", async (fresh) => {
    vi.stubEnv("ZABBIX_URL", "https://zabbix.test");
    vi.stubEnv("ZABBIX_USER", "test-user");
    vi.stubEnv("ZABBIX_PASSWORD", "test-password");
    const pops = ["sw-vilanova", "dci-datacom-vilanova", "sw-juazeiro", "sw-sousa", "sw-picos"].map((name, index) => ({ id: index + 1, name }));
    const hosts = pops.map((p) => ({ hostid: String(p.id), host: p.name }));
    const links: Link[] = [3, 4, 5].map((to_pop, index) => ({ id: index + 1, from_pop: 1, to_pop, distance_km: 40, zabbix_host: pops[to_pop - 1]!.name, zabbix_item: String(index + 1) }));
    const now = Math.floor(Date.now() / 1000);
    vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init: RequestInit) => {
      const req = JSON.parse(String(init.body));
      const result = req.method === "user.login" ? "test-token" : req.method === "host.get" ? hosts
        : req.method === "trigger.get" ? [] : req.params.filter?.key_ === "icmpping" ? hosts.slice(0, 2).map((h) => ({
          hostid: h.hostid, key_: "icmpping", lastvalue: "0", lastclock: String(now - (fresh ? 5 : 301)), status: "0", state: "0",
        })) : links.map((l) => ({ itemid: l.zabbix_item, name: "Interface lag-2 - LAG-VILANOVA: Operational status",
          key_: "net.if.status[ifOperStatus.2]", lastvalue: "2", lastclock: String(now), status: "0", state: "0", hosts: [{ host: l.zabbix_host }] }));
      return new Response(JSON.stringify({ result }));
    }));
    const { getStatus } = await import("@/server/zabbix.server");
    const result = await getStatus(pops.map((p) => p.name), links, pops);
    expect(result.repairByLink).toEqual(fresh ? { "1": "Reparo Virtex", "2": "Reparo Virtex", "3": "Reparo Virtex" } : {});
    for (const link of links) expect(result.byLink?.[String(link.id)]?.state).toBe("down");
    expect(result.byName["sw-vilanova"]?.pingDown).toBe(fresh ? true : undefined);
  });
});