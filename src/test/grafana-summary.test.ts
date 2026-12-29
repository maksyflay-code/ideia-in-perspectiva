import { describe, expect, it, vi, afterEach } from "vitest";
import { changedSignals, compareSignal48h, type SummaryRow, opticalReading, type OpticalItem } from "@/lib/grafana-summary";
import { grafanaCatalog } from "@/lib/grafana-catalog";
const item: OpticalItem = { itemid: "1", name: "Pin", hostid: "1", key_: "pin", units: "dBm", lastvalue: "-18.5", lastclock: "1000", status: "0", state: "0", value_type: "0" };
describe("Resumo óptico Grafana", () => {
  const now = 200000;
  const compare = (before: number, after: number) => compareSignal48h([{ clock: now - 48 * 3600, value: before }], { state: "reading", value: after, clock: now }, now);
  it("melhora quando o sinal passa de -20 para -17 dBm", () => { expect(compare(-20, -17)).toMatchObject({ state: "improved", delta: 3 }); });
  it("piora quando o sinal passa de -17 para -20 dBm", () => { expect(compare(-17, -20)).toMatchObject({ state: "worsened", delta: -3 }); });
  it("mantém igual quando a potência não muda na precisão exibida", () => { expect(compare(-17, -17)).toMatchObject({ state: "unchanged", delta: 0 }); });
  it("usa a primeira leitura válida somente dentro das 48 horas", () => {
    expect(compareSignal48h([{ clock: now - 48 * 3600 - 1, value: -10 }, { clock: now - 100, value: -40 }, { clock: now - 90, value: 0 }, { clock: now - 60, value: -20 }, { clock: now - 50, value: -19 }], { state: "reading", value: -17, clock: now }, now)).toMatchObject({ state: "improved", delta: 3, baseline: { clock: now - 60, value: -20 } });
  });
  it("não inventa comparação sem referência ou com sinal atual sem luz", () => {
    expect(compareSignal48h([], { state: "reading", value: -17, clock: now }, now).state).toBe("unavailable");
    expect(compareSignal48h([{ clock: now - 10, value: -17 }], { state: "no-light", value: -40, clock: now }, now).state).toBe("unavailable");
  });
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
  it("mantém apenas as duas SFP de São Sebastião sob o nome atual BASTIAO", async () => {
    const { queryZabbix } = await import("@/server/zabbix.server");
    const now = String(Math.floor(Date.now() / 1000));
    vi.mocked(queryZabbix).mockImplementation(async (method) => method === "host.get" ? [{ hostid: "1", host: "Padtec - Servidor" }] : method === "history.get" ? [] : [
      { ...item, itemid: "100", name: "POP: BASTIAO - SPVL-HB#1872 - Pin (SFP 1)", lastclock: now, lastvalue: "-20" },
      { ...item, itemid: "101", name: "POP: BASTIAO - SPVL-HB#1872 - Pin (SFP 2)", lastclock: now, lastvalue: "-21" },
    ]);
    const { readGrafanaSummary } = await import("@/server/grafana-summary.server");
    const rows = (await readGrafanaSummary()).rows.filter((r) => r.item.includes("SPVL-HB#1872"));
    expect(rows.map((r) => [r.itemid, r.value])).toEqual([["100", -20], ["101", -21]]);
  });

  it("busca a referência de cada porta e conserva a leitura atual se o histórico falhar", async () => {
    const { queryZabbix } = await import("@/server/zabbix.server");
    const row = grafanaCatalog[0]!;
    const now = Math.floor(Date.now()/1000);
    vi.mocked(queryZabbix).mockImplementation(async (method) => method === "host.get" ? [{ hostid: "1", host: row.host }] : method === "item.get" ? [{ ...item, name: row.item, lastvalue: "-17", lastclock: String(now) }] : [{ clock: String(now - 48 * 3600 + 1), value: "-20" }]);
    const { readGrafanaSummary } = await import("@/server/grafana-summary.server");
    expect((await readGrafanaSummary()).rows[0]?.comparison).toMatchObject({ state: "improved", delta: 3 });
    expect(queryZabbix).toHaveBeenCalledWith("history.get", expect.objectContaining({ itemids: ["1"], sortorder: "ASC", time_from: expect.any(Number) }));
    vi.mocked(queryZabbix).mockImplementation(async (method) => { if (method === "history.get") throw new Error("History offline"); return method === "host.get" ? [{ hostid: "1", host: row.host }] : [{ ...item, name: row.item, lastclock: String(now) }]; });
    expect((await readGrafanaSummary()).rows[0]).toMatchObject({ value: -18.5, comparison: { state: "unavailable" } });
  });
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

describe("Períodos selecionáveis do resumo", () => {
  it.each([2880, 1440, 720, 360, 60, 30])("limita comparação e consultas ao período de %i minutos", async (minutes) => {
    const now = Math.floor(Date.now()/1000);
    expect(compareSignal48h([{ clock: now - minutes * 60 - 1, value: -10 }, { clock: now - minutes * 60, value: -20 }], { state: "reading", value: -17, clock: now }, now, minutes)).toMatchObject({ state: "improved", delta: 3, baseline: { value: -20 } });
    const { queryZabbix } = await import("@/server/zabbix.server");
    const row = grafanaCatalog[0]!;
    vi.mocked(queryZabbix).mockImplementation(async (method) => method === "host.get" ? [{ hostid: "1", host: row.host }] : method === "item.get" ? [{ ...item, name: row.item, lastclock: String(now) }] : []);
    const { readGrafanaSummary, readGrafanaHistory } = await import("@/server/grafana-summary.server");
    const summary = await readGrafanaSummary(minutes);
    expect(queryZabbix).toHaveBeenCalledWith("history.get", expect.objectContaining({ time_from: summary.updatedAt - minutes * 60, sortorder: "ASC" }));
    const history = await readGrafanaHistory(row.id, minutes);
    expect(history.to - history.from).toBe(minutes * 60);
    expect(queryZabbix).toHaveBeenCalledWith("history.get", expect.objectContaining({ time_from: history.from, time_till: history.to, sortorder: "DESC" }));
  });
});

describe("Sinais com alteração", () => {
  const row = (id: string, state: SummaryRow["comparison"]["state"], delta: number | null): SummaryRow => ({
    id, family: "Padtec", host: "h", item: id, title: "", itemid: "1", state: "reading", value: -20, clock: 1,
    comparison: { state, delta, baseline: delta === null ? null : { clock: 0, value: -20 - delta } },
  });
  it("destaca quem piorou, da maior perda para a menor, e separa quem melhorou", () => {
    const result = changedSignals([row("a", "worsened", -0.5), row("b", "unchanged", 0), row("c", "worsened", -3), row("d", "improved", 1), row("e", "unavailable", null), row("f", "improved", 2)]);
    expect(result.worsened.map((r) => r.id)).toEqual(["c", "a"]);
    expect(result.improved.map((r) => r.id)).toEqual(["f", "d"]);
  });
});

describe("ECI no modelo novo do Zabbix", () => {
  it("lê o Rx pelo destino escrito no item e não inventa trecho sem porta correspondente", async () => {
    const { queryZabbix } = await import("@/server/zabbix.server");
    const now = Math.floor(Date.now() / 1000);
    const rx = (itemid: string, hostid: string, unit: string, to: string, value: string): OpticalItem => ({
      ...item, itemid, hostid, name: `OSC: osc100-u${unit}/0 - ${to} - Rx power`, key_: `dwdmECI.osc.rxPower[u${unit},0]`, lastvalue: value, lastclock: String(now),
    });
    const reference = { ...rx("9", "1", "2", "CG", "-25"), name: "OSC: osc100-u2/0 - CG - Rx power de referência", key_: "dwdmECI.osc.rxPowerReference[u2,0]" };
    vi.mocked(queryZabbix).mockImplementation(async (method, params) => {
      if (method === "host.get") return [{ hostid: "1", host: "eci-valente" }, { hostid: "2", host: "eci-fsa" }];
      if (method !== "item.get") return [];
      return "search" in (params as object) ? [rx("11", "1", "1", "SERRINHA", "-18.1"), rx("12", "1", "2", "CG", "-20.3"), reference, rx("21", "2", "0", "RIACHAO", "-21.5")] : [];
    });
    const { readGrafanaSummary } = await import("@/server/grafana-summary.server");
    const rows = (await readGrafanaSummary()).rows;
    const by = (title: string) => rows.find((r) => r.title.trim() === title);
    expect(by("ECI: VALENTE > CAPIM GROSSO")).toMatchObject({ itemid: "12", value: -20.3, item: "OSC: osc100-u2/0 - CG - Rx power" });
    expect(by("ECI: VALENTE > SERRINHA")).toMatchObject({ itemid: "11", value: -18.1 });
    expect(by("ECI: FEIRA DE SANTANA > RIACHÃO")).toMatchObject({ itemid: "21", value: -21.5 });
    expect(by("ECI: FEIRA DE SANTANA > SERRINHA")).toMatchObject({ itemid: null, state: "unavailable" });
  });
});
