import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

let directory = "";
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  if (directory) rmSync(directory, { recursive: true, force: true });
  directory = "";
});

describe("Atualização dos rompimentos existentes", () => {
  it("acrescenta os campos de evento sem apagar o registro antigo", async () => {
    directory = mkdtempSync(join(tmpdir(), "outages-migration-"));
    const moduleName = "node:sqlite";
    const { DatabaseSync } = await import(/* @vite-ignore */ moduleName) as typeof import("node:sqlite");
    const path = join(directory, "mapa.db");
    const old = new DatabaseSync(path);
    old.exec(`
      CREATE TABLE pops(id INTEGER PRIMARY KEY,name TEXT NOT NULL,city TEXT NOT NULL,lat REAL NOT NULL,lng REAL NOT NULL,notes TEXT NOT NULL DEFAULT '');
      CREATE TABLE links(id INTEGER PRIMARY KEY,from_pop INTEGER NOT NULL REFERENCES pops(id) ON DELETE CASCADE,to_pop INTEGER NOT NULL REFERENCES pops(id) ON DELETE CASCADE,distance_km REAL NOT NULL DEFAULT 0,zabbix_host TEXT NOT NULL DEFAULT '',zabbix_item TEXT NOT NULL DEFAULT '');
      CREATE TABLE channels(id INTEGER PRIMARY KEY,name TEXT NOT NULL,primary_path TEXT NOT NULL DEFAULT '[]',secondary_path TEXT NOT NULL DEFAULT '[]');
      CREATE TABLE outages(
        id INTEGER PRIMARY KEY AUTOINCREMENT,link_id INTEGER NOT NULL REFERENCES links(id) ON DELETE CASCADE,
        started_at INTEGER NOT NULL,recovered_at INTEGER,message TEXT NOT NULL DEFAULT '',rx_itemid TEXT NOT NULL DEFAULT '',
        history_type INTEGER,threshold REAL,host TEXT NOT NULL DEFAULT '',port TEXT NOT NULL DEFAULT '',before_rx REAL,
        before_clock INTEGER,after_rx REAL,after_clock INTEGER,before_checked INTEGER NOT NULL DEFAULT 0
      );
      INSERT INTO pops VALUES(1,'sw-picos','Picos',-7,-41,'');
      INSERT INTO links VALUES(50,1,1,20,'','');
      INSERT INTO outages(id,link_id,started_at,message) VALUES(10,50,1000,'Porta caída');
    `);
    old.close();
    vi.stubEnv("DATABASE_PATH", path);
    vi.stubEnv("SEED_DEMO", "0");
    vi.resetModules();
    const { getDb } = await import("@/server/db.server");
    const db = await getDb();
    const columns = (db.prepare("PRAGMA table_info(outages)").all() as { name: string }[]).map((column) => column.name);
    expect(columns).toEqual(expect.arrayContaining(["detected_start_at", "detected_recovery_at", "start_eventid", "recovery_eventid", "events_checked"]));
    expect(db.prepare("SELECT id,started_at,events_checked FROM outages").get()).toMatchObject({ id: 10, started_at: 1000, events_checked: 0 });
    const now = Math.floor(Date.now() / 1000);
    db.prepare("INSERT INTO outages(id,link_id,started_at,recovered_at,before_rx,before_clock,before_checked,after_rx,after_clock) VALUES(11,50,?,?,?,?,?,?,?)").run(now - 3600, now - 1800, -21.2, now - 3700, 1, -20.2, now - 1800);
    db.prepare("INSERT INTO outage_ports(outage_id,rx_itemid,history_type,threshold,before_rx,before_clock,before_checked,after_rx,after_clock) VALUES(11,'99480',0,0,?,?,1,?,?)").run(-21.2, now - 3700, -20.2, now - 1800);
    db.exec("PRAGMA user_version = 1");
    (db as unknown as { close: () => void }).close();
    vi.resetModules();
    const reopened = await (await import("@/server/db.server")).getDb();
    expect(reopened.prepare("PRAGMA user_version").get()).toMatchObject({ user_version: 2 });
    expect(reopened.prepare("SELECT before_checked,before_rx,after_rx,after_clock FROM outages WHERE id=11").get()).toMatchObject({ before_checked: 0, before_rx: -21.2, after_rx: -20.2, after_clock: now - 1800 });
    expect(reopened.prepare("SELECT before_checked,before_rx,after_rx FROM outage_ports WHERE outage_id=11").get()).toMatchObject({ before_checked: 0, before_rx: -21.2, after_rx: -20.2 });
    (reopened as unknown as { close: () => void }).close();

  });
});
