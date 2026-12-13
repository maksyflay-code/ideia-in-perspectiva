import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/server/db.server";
import type { Link } from "@/lib/network.types";
import type { LinkStatus } from "@/lib/link-status";
import type { RepairOpticalSample } from "@/lib/outages";
import { queryZabbix } from "@/server/zabbix.server";
import { fillBeforeSignals, readOutages, syncOutages } from "@/server/outages.server";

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
      before_checked INTEGER NOT NULL DEFAULT 0
    );
    CREATE UNIQUE INDEX outages_one_open_per_link ON outages(link_id) WHERE recovered_at IS NULL;
    INSERT INTO links VALUES(50),(51);
  `);
  return db;
}

describe("Rompimentos e validação do reparo", () => {
  beforeEach(() => vi.mocked(queryZabbix).mockReset());

  it("Capim Grosso × Mairi abre uma vez, ignora unknown e guarda o sinal depois do reparo", async () => {
    const db = await database();
    syncOutages(db as Db, [link], { "50": down }, { "50": sample }, 1000);
    syncOutages(db as Db, [link], { "50": down }, { "50": sample }, 1060);
    syncOutages(db as Db, [link], { "50": { state: "unknown", message: "Sem leitura" } }, {}, 1100);
    let result = readOutages(db as Db);
    expect(result.active).toHaveLength(1);
    expect(result.active[0]).toMatchObject({ linkId: 50, startedAt: 1000, recoveredAt: null, message: "Porta caída" });

    const repaired = { ...sample, rx: -12.4, clock: 1199 };
    syncOutages(db as Db, [link], { "50": up }, { "50": repaired }, 1200);
    result = readOutages(db as Db);
    expect(result.active).toHaveLength(0);
    expect(result.recovered[0]).toMatchObject({ linkId: 50, recoveredAt: 1200, after: { rx: -12.4, clock: 1199 } });
    db.close();
  });

  it("usa a última potência boa anterior, não uma leitura de fibra sem luz", async () => {
    const db = await database();
    syncOutages(db as Db, [link], { "50": down }, { "50": sample }, 1000);
    vi.mocked(queryZabbix).mockResolvedValue([
      { clock: "999", value: "-40" },
      { clock: "950", value: "-19" },
      { clock: "900", value: "-12.75" },
    ]);
    await fillBeforeSignals(db as Db);
    expect(readOutages(db as Db).active[0]?.before).toEqual({ rx: -19, clock: 950 });
    expect(vi.mocked(queryZabbix).mock.calls[0]?.[1]).toMatchObject({ itemids: ["9000"], history: 0, time_till: 1000 });
    db.close();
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

  it("preenche depois uma leitura que estava ausente na normalização", async () => {
    const db = await database();
    syncOutages(db as Db, [link], { "50": down }, {}, 1000);
    syncOutages(db as Db, [link], { "50": up }, {}, 1100);
    expect(readOutages(db as Db).recovered[0]?.after).toBeNull();
    const repaired = { ...sample, rx: -11.5, clock: 1150 };
    syncOutages(db as Db, [link], { "50": up }, { "50": repaired }, 1200);
    expect(readOutages(db as Db).recovered[0]?.after).toEqual({ rx: -11.5, clock: 1150 });
    db.close();
  });
});
