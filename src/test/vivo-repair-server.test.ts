import { afterEach, describe, expect, it, vi } from "vitest";
import type { Link } from "@/lib/network.types";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules(); });
describe("Reparo via Vivo na consulta do mapa", () => {
  it("usa o nome do item salvo, mantém o estado e distingue outro cabo entre as mesmas pontas", async () => {
    vi.stubEnv("ZABBIX_URL", "https://zabbix.test");
    vi.stubEnv("ZABBIX_USER", "test-user");
    vi.stubEnv("ZABBIX_PASSWORD", "test-password");
    const links: Link[] = [1, 2].map((id) => ({ id, from_pop: 1, to_pop: 2, distance_km: 40,
      zabbix_host: "sw-vtal", zabbix_item: String(id), notes: "Reparo Voanet" }));
    const before = structuredClone(links);
    const requests: { method: string; params: { output?: string[] } }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init: RequestInit) => {
      const request = JSON.parse(String(init.body));
      requests.push(request);
      const result = request.method === "user.login" ? "test-token" : request.method === "item.get" ? links.map((l) => ({
        itemid: String(l.id), name: l.id === 1 ? "Interface lag-6 - LAG-FSA-VIA-VIVO: Operational status" : "Interface lag-11 - LAG-TRANSITOS-VOANET: Operational status",
        key_: "net.if.status[ifOperStatus.1]", lastvalue: "2", lastclock: String(Math.floor(Date.now() / 1000)), status: "0", state: "0", hosts: [{ host: "sw-vtal" }],
      })) : [];
      return new Response(JSON.stringify({ result }));
    }));
    const { getStatus } = await import("@/server/zabbix.server");
    const result = await getStatus([], links, [{ id: 1, name: "sw-fsa1" }, { id: 2, name: "sw-vtal" }]);
    expect(result.repairByLink).toEqual({ "1": "Reparo Tely" });
    expect(result.byLink?.["1"]?.state).toBe("down");
    expect(result.byLink?.["2"]?.state).toBe("down");
    expect(links).toEqual(before);
    expect(requests.filter((r) => r.method === "item.get")).toHaveLength(1);
    expect(requests.find((r) => r.method === "item.get")?.params.output).toContain("name");
  });
});