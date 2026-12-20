import { describe, expect, it, vi, afterEach } from "vitest";
import { opticalReading, type OpticalItem } from "@/lib/grafana-summary";
import { grafanaCatalog } from "@/lib/grafana-catalog";
const item: OpticalItem = { itemid: "1", name: "Pin", hostid: "1", key_: "pin", units: "dBm", lastvalue: "-18.5", lastclock: "1000", status: "0", state: "0", value_type: "0" };
describe("Resumo óptico Grafana", () => {
  it("mostra a potência real em dBm sem usar Tx", () => { expect(opticalReading(item, 1010)).toEqual({ state: "reading", value: -18.5, clock: 1000 }); expect(grafanaCatalog.every((r) => !/Tx|Pout|reference/i.test(r.item))).toBe(true); });
  it("marca -40 como sem luz sem declarar rompimento", () => { expect(opticalReading({ ...item, lastvalue: "-40" }, 1010).state).toBe("no-light"); });
  it("não inventa leitura para zero, ausência ou item não suportado", () => { expect(opticalReading({ ...item, lastvalue: "0" }, 1010).value).toBeNull(); expect(opticalReading(undefined, 1010).state).toBe("unavailable"); expect(opticalReading({ ...item, state: "1" }, 1010).value).toBeNull(); });
  it("rejeita dados com mais de cinco minutos e unidades desconhecidas", () => { expect(opticalReading(item, 1301).state).toBe("unavailable"); expect(opticalReading({ ...item, units: "bps" }, 1010).value).toBeNull(); });
  it("converte mdBm explicitamente sem transformar 0,89 em 890 dBm", () => { expect(opticalReading({ ...item, lastvalue: "890", units: "mdBm" }, 1010).value).toBe(.89); });
  it("preserva portas separadas e não duplica consultas", () => { expect(new Set(grafanaCatalog.map((r) => `${r.host}|${r.item}`)).size).toBe(grafanaCatalog.length); expect(grafanaCatalog.filter((r) => r.item.includes('PINHOES - SPVL-HB#5422'))).toHaveLength(2); });
});
vi.mock("@/server/zabbix.server", () => ({ queryZabbix: vi.fn() }));
afterEach(() => vi.clearAllMocks());
describe("Consulta do resumo", () => {
  it("resolve pelo host e nome exatos e rejeita item ambíguo", async () => {
    const { queryZabbix } = await import("@/server/zabbix.server");
    const row = grafanaCatalog[0]!;
    vi.mocked(queryZabbix).mockImplementation(async (method) => method === "host.get" ? [{ hostid: "1", host: row.host }] : [{ ...item, name: row.item, lastclock: String(Math.floor(Date.now()/1000)) }, { ...item, itemid: "2", name: row.item }]);
    const { readGrafanaSummary } = await import("@/server/grafana-summary.server");
    const data = await readGrafanaSummary();
    expect(data.rows[0]?.itemid).toBeNull(); expect(data.rows[0]?.state).toBe("unavailable");
  });
  it("solicita 48 horas de histórico somente para o item selecionado", async () => {
    const { queryZabbix } = await import("@/server/zabbix.server");
    const row = grafanaCatalog[0]!;
    vi.mocked(queryZabbix).mockImplementation(async (method) => method === "host.get" ? [{ hostid: "1", host: row.host }] : method === "item.get" ? [{ ...item, name: row.item }] : []);
    const { readGrafanaHistory } = await import("@/server/grafana-summary.server");
    const data = await readGrafanaHistory(row.id);
    expect(data.to-data.from).toBe(48*3600); expect(queryZabbix).toHaveBeenCalledWith("history.get", expect.objectContaining({ itemids: ["1"], time_from: data.from, limit: 2000 }));
  });
});
