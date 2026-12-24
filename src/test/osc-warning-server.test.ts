import { afterEach, describe, expect, it, vi } from "vitest";
import { FSA_SERRINHA_OSC } from "@/lib/osc-warning";
import type { Link } from "@/lib/network.types";

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("@/server/zabbix.server", () => ({ queryZabbix: query }));
import { readOscWarnings } from "@/server/osc-warning.server";
const links: Link[] = [{ id: 169, from_pop: 1, to_pop: 2, distance_km: 80, zabbix_host: "Padtec - Servidor", zabbix_item: "168917", monitor_kind: "padtec_loss" }];
const pops = [{ id: 1, name: "padtec-fsa" }, { id: 2, name: "padtec-serrinha" }];
afterEach(() => vi.resetAllMocks());

describe("Consulta OSC somente leitura", () => {
  it("busca os dois itens confirmados sem substituir o item Loss da ligação", async () => {
    const original = structuredClone(links);
    query.mockResolvedValue(FSA_SERRINHA_OSC.map((e) => ({ itemid: e.itemid, key_: e.key,
      lastvalue: "1", lastclock: String(Math.floor(Date.now() / 1000) - 10), status: "0", state: "0", hosts: [{ host: "Padtec - Servidor" }] })));
    expect((await readOscWarnings(links, pops))[0]).toMatchObject({ linkId: 169, state: "down" });
    expect(query).toHaveBeenCalledExactlyOnceWith("item.get", expect.objectContaining({ itemids: ["151296", "151214"], selectHosts: ["host"] }));
    expect(links).toEqual(original);
  });
  it("uma falha na consulta aparece como indisponível, não como OSC normal", async () => {
    query.mockRejectedValue(new Error("unavailable"));
    expect((await readOscWarnings(links, pops))[0]?.state).toBe("unknown");
  });
  it("não consulta nem associa OSC a Telxius × Candeias ou cabos paralelos", async () => {
    expect(await readOscWarnings(links, [{ id: 1, name: "padtec-telxius" }, { id: 2, name: "padtec-candeias" }])).toEqual([]);
    expect(await readOscWarnings([...links, { ...links[0]!, id: 170 }], pops)).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });
});