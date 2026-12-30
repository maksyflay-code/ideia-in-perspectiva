import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/server/db.server";
import type { Link } from "@/lib/network.types";
import type { LinkStatus } from "@/lib/link-status";
import type { RepairOpticalSample } from "@/lib/outages";
import { queryZabbix } from "@/server/zabbix.server";
import { interfaceStatus, type InterfaceItem } from "@/lib/link-status";
import { fillBeforeSignals, readOutages, syncEventTimes, syncOutages, readCurrentRepairSignals } from "@/server/outages.server";

vi.mock("@/server/zabbix.server", () => ({ queryZabbix: vi.fn() }));

const link: Link = { id: 50, from_pop: 1, to_pop: 2, distance_km: 40, zabbix_host: "sw-capimgrosso", zabbix_item: "94500", monitor_kind: "interface" };
const sample: RepairOpticalSample = { rx: -40, threshold: -20, clock: 999, rxItemId: "9000", historyType: 0, host: "sw-capimgrosso", port: "Interface MAIRI1-3" };
const down: LinkStatus = { state: "down", message: "Porta caída" };
const up: LinkStatus = { state: "up", message: "Porta ativa" };

async function database() {
  const moduleName = "node:sqlite";
  const { DatabaseSync } = await import(/* @vite-ignore */ moduleName) as typeof import("node:sqlite");
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE links(id INTEGER PRIMARY KEY);
    CREATE TABLE outages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      link_id INTEGER NOT NULL REFERENCES links(id) ON DELETE CASCADE,
      started_at INTEGER NOT NULL,
      recovered_at INTEGER,
      message TEXT NOT NULL DEFAULT '',
      rx_itemid TEXT NOT NULL DEFAULT '',
      history_type INTEGER,
      threshold REAL,
      host TEXT NOT NULL DEFAULT '',
      port TEXT NOT NULL DEFAULT '',
      before_rx REAL,
      before_clock INTEGER,
      after_rx REAL,
      after_clock INTEGER,
      before_checked INTEGER NOT NULL DEFAULT 0,
      detected_start_at INTEGER,
      detected_recovery_at INTEGER,
      start_eventid TEXT NOT NULL DEFAULT '',
      recovery_eventid TEXT NOT NULL DEFAULT '',
      events_checked INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE outage_ports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      outage_id INTEGER NOT NULL REFERENCES outages(id) ON DELETE CASCADE,
      rx_itemid TEXT NOT NULL,
      history_type INTEGER NOT NULL,
      threshold REAL NOT NULL,
      host TEXT NOT NULL DEFAULT '',
      port TEXT NOT NULL DEFAULT '',
      before_rx REAL,
      before_clock INTEGER,
      after_rx REAL,
      after_clock INTEGER,
      before_checked INTEGER NOT NULL DEFAULT 0,
      UNIQUE(outage_id, rx_itemid)
    );
    CREATE UNIQUE INDEX outages_one_open_per_link ON outages(link_id) WHERE recovered_at IS NULL;
    INSERT INTO links VALUES(50),(51);
  `);
  return db;
}

describe("Rompimentos e validação do reparo", () => {
  beforeEach(() => {
    vi.mocked(queryZabbix).mockReset();
  });
  it("abre apenas o cabo OLP da Line 1, mantém unknown aberto e só encerra com sinal normal", async () => {
    const db = await database();
    const lines = [50, 51].map((id) => ({ ...link, id, zabbix_host: "dci-datacom-jacobina", zabbix_item: id === 50 ? "194622" : "194626" }));
    const state = (line: number, value: string, clock = "1000") => interfaceStatus({ itemid: line === 1 ? "194622" : "194626", key_: `dwdmDMOS.olp.line${line}SignalStatus[1,5,1]`, lastvalue: value, lastclock: clock, status: "0", state: "0", hosts: [{ host: "dci-datacom-jacobina" }] } as InterfaceItem, "dci-datacom-jacobina", 1000_000);
    try {
      syncOutages(db as Db, lines, { "50": state(1, "2"), "51": state(2, "1") }, {}, 1000);
      expect(readOutages(db as Db).active.map((o) => o.linkId)).toEqual([50]);
      syncOutages(db as Db, lines, { "50": state(1, "-1"), "51": state(2, "1") }, {}, 1020);
      expect(readOutages(db as Db).active).toHaveLength(1);
      syncOutages(db as Db, lines, { "50": state(1, "1"), "51": state(2, "1") }, {}, 1040);
      expect(readOutages(db as Db).active).toHaveLength(0);
      expect(readOutages(db as Db).recovered[0]).toMatchObject({ linkId: 50, recoveredAt: 1040 });
    } finally { db.close(); }
  });

  it("Capim Grosso × Mairi abre uma vez, ignora unknown e guarda o sinal depois do reparo", async () => {
    const db = await database();
    syncOutages(db as Db, [link], { "50": down }, { "50": [sample] }, 1000);
    syncOutages(db as Db, [link], { "50": down }, { "50": [sample] }, 1060);
    syncOutages(db as Db, [link], { "50": { state: "unknown", message: "Sem leitura" } }, {}, 1100);
    let result = readOutages(db as Db);
    expect(result.active).toHaveLength(1);
    expect(result.active[0]).toMatchObject({ linkId: 50, startedAt: 1000, recoveredAt: null, message: "Porta caída" });

    const repaired = { ...sample, rx: -12.4, clock: 1199 };
    syncOutages(db as Db, [link], { "50": up }, { "50": [repaired] }, 1200);
    result = readOutages(db as Db);
    expect(result.active).toHaveLength(0);
    expect(result.recovered[0]).toMatchObject({ linkId: 50, recoveredAt: 1200, after: { rx: -12.4, clock: 1199 } });
    expect(result.recovered[0]?.ports[0]?.after).toEqual({ rx: -12.4, clock: 1199 });
    db.close();
  });

  it("usa o máximo válido anterior, não a média, a última leitura ou fibra sem luz", async () => {
    const db = await database();
    syncOutages(db as Db, [link], { "50": down }, { "50": [sample] }, 1000);
    vi.mocked(queryZabbix).mockResolvedValue([
      { clock: "999", value: "-40" },
      { clock: "950", value: "-19" },
      { clock: "900", value: "-12.75" },
    ]);
    await fillBeforeSignals(db as Db);
    expect(readOutages(db as Db).active[0]?.before).toEqual({ rx: -12.75, clock: 900 });
    expect(vi.mocked(queryZabbix).mock.calls[0]?.[1]).toMatchObject({ itemids: ["9000"], history: 0, time_till: 1000 });
    db.close();
  });

  it("usa o maior Rx das 48 horas, não o último sinal estável", async () => {
    const db = await database();
    const startedAt = 1_000_000;
    syncOutages(db as Db, [link], { "50": down }, { "50": [{ ...sample, threshold: 0 }] }, startedAt);
    const at = (minutes: number, value: string) => ({ clock: String(startedAt - minutes * 60), value });
    vi.mocked(queryZabbix).mockResolvedValue([
      at(0, "-48.1"), at(1, "-48.1"), at(2, "-48.1"),
      at(3, "-22.1"), at(4, "-21"), at(5, "-21.1"),
      at(6, "-48.1"), at(7, "-48.1"),
      at(8, "-21.1"),
      at(9, "-48.1"), at(170, "-48.1"),
      at(171, "-21.2"), at(190, "-21"), at(210, "-20.8"),
    ]);
    await fillBeforeSignals(db as Db);
    expect(readOutages(db as Db).active[0]?.ports[0]?.before).toEqual({ rx: -20.8, clock: startedAt - 210 * 60 });
    db.close();
  });

  it("busca somente as 48 horas anteriores à falha e aceita a leitura no limite da janela", async () => {
    const db = await database();
    const startedAt = 1_000_000;
    const boundary = startedAt - 48 * 60 * 60;
    syncOutages(db as Db, [link], { "50": down }, { "50": [sample] }, startedAt);
    vi.mocked(queryZabbix).mockResolvedValue([
      { clock: String(startedAt + 1), value: "-11" },
      { clock: String(boundary - 1), value: "-12" },
      { clock: String(boundary), value: "-19" },
    ]);
    await fillBeforeSignals(db as Db);
    expect(vi.mocked(queryZabbix).mock.calls[0]?.[1]).toMatchObject({ time_from: boundary, time_till: startedAt });
    expect(readOutages(db as Db).active[0]?.ports[0]?.before).toEqual({ rx: -19, clock: boundary });
    db.close();
  });

  it("revalida sinais antigos fora das 48 horas sem alterar o depois do reparo", async () => {
    const db = await database();
    const startedAt = 1_000_000;
    syncOutages(db as Db, [link], { "50": down }, { "50": [sample] }, startedAt);
    syncOutages(db as Db, [link], { "50": up }, { "50": [{ ...sample, rx: -11, clock: startedAt + 100 }] }, startedAt + 100);
    const oldClock = startedAt - 48 * 60 * 60 - 1;
    db.prepare("UPDATE outages SET before_rx=-12,before_clock=?,before_checked=1").run(oldClock);
    db.prepare("UPDATE outage_ports SET before_rx=-12,before_clock=?,before_checked=1").run(oldClock);
    vi.mocked(queryZabbix).mockResolvedValue([{ clock: String(oldClock), value: "-12" }]);
    await fillBeforeSignals(db as Db);
    const repaired = readOutages(db as Db).recovered[0];
    expect(repaired?.before).toBeNull();
    expect(repaired?.ports[0]?.before).toBeNull();
    expect(repaired?.ports[0]?.after).toEqual({ rx: -11, clock: startedAt + 100 });
    db.close();
  });

  it("porta com limite 0 (não informado) ainda encontra o sinal anterior e não mostra limite", async () => {
    const db = await database();
    syncOutages(db as Db, [link], { "50": down }, { "50": [{ ...sample, threshold: 0 }] }, 1000);
    vi.mocked(queryZabbix).mockResolvedValue([
      { clock: "999", value: "-40" },
      { clock: "960", value: "0" },
      { clock: "950", value: "-19.1" },
    ]);
    await fillBeforeSignals(db as Db);
    const port = readOutages(db as Db).active[0]?.ports[0];
    expect(port?.before).toEqual({ rx: -19.1, clock: 950 });
    expect(port?.threshold).toBeNull();
    db.close();
  });

  it("guarda antes e depois separados para MAIRI1, MAIRI2 e MAIRI3", async () => {
    const db = await database();
    const portSamples = ["MAIRI1", "MAIRI2", "MAIRI3"].map((port, index) => ({
      ...sample, rxItemId: `900${index}`, port: `Interface ${port}`, rx: -40,
    }));
    syncOutages(db as Db, [link], { "50": down }, { "50": portSamples }, 1000);
    vi.mocked(queryZabbix).mockImplementation(async (_method, params) => {
      const id = (params as { itemids: string[] }).itemids[0] ?? "9000";
      const index = Number(id.at(-1));
      return [{ clock: "950", value: String(-14 - index) }];
    });
    await fillBeforeSignals(db as Db);
    const repaired = portSamples.map((item, index) => ({ ...item, rx: -11 - index, clock: 1199 }));
    syncOutages(db as Db, [link], { "50": up }, { "50": repaired }, 1200);
    const ports = readOutages(db as Db).recovered[0]?.ports;
    expect(ports).toMatchObject([
      { rxItemId: "9000", port: "Interface MAIRI1", before: { rx: -14 }, after: { rx: -11 } },
      { rxItemId: "9001", port: "Interface MAIRI2", before: { rx: -15 }, after: { rx: -12 } },
      { rxItemId: "9002", port: "Interface MAIRI3", before: { rx: -16 }, after: { rx: -13 } },
    ]);
    const historyCalls = vi.mocked(queryZabbix).mock.calls;
    expect(historyCalls).toHaveLength(3);
    expect(historyCalls.map((call) => (call[1] as { itemids: string[] }).itemids[0])).toEqual(["9000", "9001", "9002"]);
    db.close();
  });

  it("reparo Padtec já encerrado com Pin 0 ganha o antes real, mas nunca mostra 0 como depois", async () => {
    const db = await database();
    syncOutages(db as Db, [link], { "50": down }, {}, 1000);
    syncOutages(db as Db, [link], { "50": up }, {}, 1100);
    const unavailable = { ...sample, rx: 0, threshold: 0, clock: 1200, hasReading: false };
    syncOutages(db as Db, [link], { "50": up }, { "50": [unavailable] }, 1210);
    vi.mocked(queryZabbix).mockResolvedValue([{ clock: "950", value: "-9.25" }]);
    await fillBeforeSignals(db as Db);
    const repaired = readOutages(db as Db).recovered[0];
    expect(repaired?.after).toBeNull();
    expect(repaired?.ports[0]).toMatchObject({ rxItemId: "9000", before: { rx: -9.25, clock: 950 }, after: null });
    db.close();
  });

  it("remove o registro aberto só por sinal baixo quando a porta está up, sem virar reparo", async () => {
    const db = await database();
    const low = "Sinal abaixo do limite · Rx -26.8 dBm · limite -26.0 dBm";
    syncOutages(db as Db, [link], { "50": { state: "down", message: low } }, { "50": [sample] }, 1000);
    syncOutages(db as Db, [link], { "50": { state: "unknown", message: "Sem leitura" } }, {}, 1050);
    expect(readOutages(db as Db).active).toHaveLength(1);
    syncOutages(db as Db, [link], { "50": { state: "degraded", message: low } }, { "50": [sample] }, 1100);
    const result = readOutages(db as Db);
    expect(result.active).toHaveLength(0);
    expect(result.recovered).toHaveLength(0);
  });

  it("porta caída continua em rompimentos mesmo com sinal atenuado depois", async () => {
    const db = await database();
    syncOutages(db as Db, [link], { "50": down }, { "50": [sample] }, 1000);
    syncOutages(db as Db, [link], { "50": { state: "degraded", message: "Sinal abaixo do limite · Rx -26.8 dBm · limite -26.0 dBm" } }, { "50": [sample] }, 1100);
    expect(readOutages(db as Db).active).toHaveLength(1);
  });

  it("mantém cabos paralelos separados pelo ID da ligação", async () => {
    const db = await database();
    const second = { ...link, id: 51 };
    syncOutages(db as Db, [link, second], { "50": down, "51": down }, {}, 1000);
    syncOutages(db as Db, [link, second], { "50": up, "51": down }, {}, 1100);
    const result = readOutages(db as Db);
    expect(result.active.map((item) => item.linkId)).toEqual([51]);
    expect(result.recovered.map((item) => item.linkId)).toEqual([50]);
    db.close();
  });

  it("preenche depois uma leitura ausente, mesmo com o trecho ainda atenuado", async () => {
    const db = await database();
    syncOutages(db as Db, [link], { "50": down }, {}, 1000);
    syncOutages(db as Db, [link], { "50": up }, {}, 1100);
    expect(readOutages(db as Db).recovered[0]?.after).toBeNull();
    const repaired = { ...sample, rx: -11.5, clock: 1150 };
    syncOutages(db as Db, [link], { "50": { state: "degraded", message: "Sinal atenuado" } }, { "50": [repaired] }, 1200);
    expect(readOutages(db as Db).recovered[0]?.after).toEqual({ rx: -11.5, clock: 1150 });
    expect(readOutages(db as Db).active).toHaveLength(0);
    db.close();
  });

  it("não usa como depois do reparo uma leitura anterior à normalização", async () => {
    const db = await database();
    syncOutages(db as Db, [link], { "50": down }, {}, 1000);
    syncOutages(db as Db, [link], { "50": up }, {}, 1100);
    const stale = { ...sample, rx: -11.5, clock: 1050 };
    syncOutages(db as Db, [link], { "50": up }, { "50": [stale] }, 1200);
    expect(readOutages(db as Db).recovered[0]?.after).toBeNull();
    expect(readOutages(db as Db).recovered[0]?.ports).toEqual([]);
    db.close();
  });

  it("corrige início e reparo pelos eventos e refaz o histórico até a falha real", async () => {
    const db = await database();
    syncOutages(db as Db, [link], { "50": down }, { "50": [sample] }, 1000);
    vi.mocked(queryZabbix).mockResolvedValueOnce([{ clock: "950", value: "-19" }]);
    await fillBeforeSignals(db as Db);
    expect(readOutages(db as Db).active[0]?.before).toEqual({ rx: -19, clock: 950 });

    let recovered = false;
    vi.mocked(queryZabbix).mockImplementation(async (method) => {
      if (method === "trigger.get") return [{ triggerid: "700" }];
      if (method === "event.get") return recovered ? [
        { eventid: "900", objectid: "700", clock: "1150", value: "0", r_eventid: "0" },
        { eventid: "800", objectid: "700", clock: "820", value: "1", r_eventid: "900" },
      ] : [{ eventid: "800", objectid: "700", clock: "820", value: "1", r_eventid: "0" }];
      if (method === "history.get") return [{ clock: "810", value: "-12.5" }];
      return [];
    });
    await syncEventTimes(db as Db, [link]);
    expect(readOutages(db as Db).active[0]).toMatchObject({ startedAt: 820, startExact: true, before: null });
    await fillBeforeSignals(db as Db);
    expect(readOutages(db as Db).active[0]?.before).toEqual({ rx: -12.5, clock: 810 });
    const historyCalls = vi.mocked(queryZabbix).mock.calls.filter((call) => call[0] === "history.get");
    expect(historyCalls.at(-1)?.[1]).toMatchObject({ time_till: 820 });

    syncOutages(db as Db, [link], { "50": up }, { "50": [{ ...sample, rx: -11, clock: 1199 }] }, 1200);
    recovered = true;
    await syncEventTimes(db as Db, [link]);
    expect(readOutages(db as Db).recovered[0]).toMatchObject({
      startedAt: 820, recoveredAt: 1150, startExact: true, recoveryExact: true,
    });
    db.close();
  });

  it("descarta como depois do reparo uma leitura anterior ao evento real de recuperação", async () => {
    const db = await database();
    syncOutages(db as Db, [link], { "50": down }, { "50": [sample] }, 1000);
    syncOutages(db as Db, [link], { "50": up }, { "50": [{ ...sample, rx: -40, clock: 1140 }] }, 1200);
    vi.mocked(queryZabbix).mockImplementation(async (method) => {
      if (method === "trigger.get") return [{ triggerid: "700" }];
      if (method === "event.get") return [
        { eventid: "900", objectid: "700", clock: "1150", value: "0", r_eventid: "0" },
        { eventid: "800", objectid: "700", clock: "990", value: "1", r_eventid: "900" },
      ];
      return [];
    });
    await syncEventTimes(db as Db, [link]);
    let repaired = readOutages(db as Db).recovered[0];
    expect(repaired).toMatchObject({ recoveredAt: 1150, after: null });
    expect(repaired?.ports[0]?.after).toBeNull();
    syncOutages(db as Db, [link], { "50": up }, { "50": [{ ...sample, rx: -11, clock: 1260 }] }, 1300);
    repaired = readOutages(db as Db).recovered[0];
    expect(repaired?.after).toEqual({ rx: -11, clock: 1260 });
    expect(repaired?.ports[0]?.after).toEqual({ rx: -11, clock: 1260 });
    db.close();
  });
});


describe("Último Rx atual dos reparos", () => {
  it("consulta o mesmo item por porta, acompanha mudanças e preserva a normalização", async () => {
    const db = await database();
    syncOutages(db as Db, [link], { "50": down }, { "50": [sample] }, 1000);
    syncOutages(db as Db, [link], { "50": up }, { "50": [{ ...sample, rx: -20.2, clock: 1200 }] }, 1200);
    const saved = readOutages(db as Db);
    const item = { itemid: "9000", lastvalue: "-20.23", lastclock: "1900", state: "0", status: "0", hosts: [{ host: sample.host }] };
    vi.mocked(queryZabbix).mockResolvedValue([item]);
    const first = await readCurrentRepairSignals(saved, 2000);
    expect(first.recovered[0]?.ports[0]?.current).toEqual({ rx: -20.23, clock: 1900 });
    expect(vi.mocked(queryZabbix).mock.calls.at(-1)).toEqual(["item.get", expect.objectContaining({ itemids: ["9000"] })]);
    vi.mocked(queryZabbix).mockResolvedValue([{ ...item, lastvalue: "-21", lastclock: "1950" }]);
    expect((await readCurrentRepairSignals(saved, 2000)).recovered[0]?.ports[0]?.current?.rx).toBe(-21);
    expect(readOutages(db as Db).recovered[0]?.ports[0]?.after).toEqual({ rx: -20.2, clock: 1200 });
    db.close();
  });
  it.each([
    { lastclock: "1600" }, { lastclock: "2100" }, { lastclock: "1199" },
    { state: "1" }, { status: "1" }, { lastvalue: "" }, { lastvalue: "0" },
    { hosts: [{ host: "sw-outro" }] },
  ])("não substitui uma leitura atual inválida pelo sinal salvo: %j", async (invalid) => {
    const db = await database();
    syncOutages(db as Db, [link], { "50": down }, { "50": [sample] }, 1000);
    syncOutages(db as Db, [link], { "50": up }, { "50": [{ ...sample, rx: -20.2, clock: 1200 }] }, 1200);
    vi.mocked(queryZabbix).mockResolvedValue([{ itemid: "9000", lastvalue: "-20", lastclock: "1900", state: "0", status: "0", hosts: [{ host: sample.host }], ...invalid }]);
    const result = await readCurrentRepairSignals(readOutages(db as Db), 2000);
    expect(result.recovered[0]?.ports[0]?.current).toBeNull();
    expect(result.recovered[0]?.ports[0]?.after?.rx).toBe(-20.2);
    db.close();
  });
  it("falha de consulta deixa o atual indisponível", async () => {
    const db = await database();
    syncOutages(db as Db, [link], { "50": down }, { "50": [sample] }, 1000);
    syncOutages(db as Db, [link], { "50": up }, { "50": [sample] }, 1200);
    vi.mocked(queryZabbix).mockRejectedValue(new Error("indisponível"));
    expect((await readCurrentRepairSignals(readOutages(db as Db), 2000)).recovered[0]?.ports[0]?.current).toBeNull();
    db.close();
  });
});


it("consulta também o item Rx de um reparo antigo sem linhas por porta", async () => {
  const db = await database();
  syncOutages(db as Db, [link], { "50": down }, { "50": [sample] }, 1000);
  syncOutages(db as Db, [link], { "50": up }, { "50": [{ ...sample, rx: -20.2, clock: 1200 }] }, 1200);
  db.exec("DELETE FROM outage_ports");
  vi.mocked(queryZabbix).mockResolvedValue([{ itemid: "9000", lastvalue: "-20.23", lastclock: "1900", state: "0", status: "0", hosts: [{ host: sample.host }] }]);
  expect((await readCurrentRepairSignals(readOutages(db as Db), 2000)).recovered[0]?.current).toEqual({ rx: -20.23, clock: 1900 });
  expect(readOutages(db as Db).recovered[0]?.after?.rx).toBe(-20.2);
  db.close();
});
