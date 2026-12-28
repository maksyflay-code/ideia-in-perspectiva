// SQLite storage using Node's built-in node:sqlite (no native deps, works in Docker on Node 22+).
// The module name is held in a variable so bundlers never try to resolve it statically.
type Stmt = {
  all: (...a: unknown[]) => unknown[];
  get: (...a: unknown[]) => unknown;
  run: (...a: unknown[]) => { lastInsertRowid: number | bigint; changes: number | bigint };
};
export type Db = { exec: (sql: string) => void; prepare: (sql: string) => Stmt };

let dbPromise: Promise<Db> | undefined;

export function getDb(): Promise<Db> {
  if (!dbPromise) dbPromise = open();
  return dbPromise;
}

async function open(): Promise<Db> {
  const modName = "node:sqlite";
  const { DatabaseSync } = (await import(/* @vite-ignore */ modName)) as {
    DatabaseSync: new (path: string) => Db;
  };
  const fs = (await import(/* @vite-ignore */ "node:fs")) as typeof import("node:fs");
  const path = process.env["DATABASE_PATH"] || "./data/mapa.db";
  const dir = path.substring(0, path.lastIndexOf("/"));
  if (dir) fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS pops (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      city TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      notes TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_pop INTEGER NOT NULL REFERENCES pops(id) ON DELETE CASCADE,
      to_pop INTEGER NOT NULL REFERENCES pops(id) ON DELETE CASCADE,
      distance_km REAL NOT NULL DEFAULT 0,
      zabbix_host TEXT NOT NULL DEFAULT '',
      zabbix_item TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS channels (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      primary_path TEXT NOT NULL DEFAULT '[]',
      secondary_path TEXT NOT NULL DEFAULT '[]'
    );
    CREATE TABLE IF NOT EXISTS outages (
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
    CREATE TABLE IF NOT EXISTS outage_ports (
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
    CREATE UNIQUE INDEX IF NOT EXISTS outages_one_open_per_link ON outages(link_id) WHERE recovered_at IS NULL;
    CREATE INDEX IF NOT EXISTS outages_recent ON outages(recovered_at DESC);
    CREATE INDEX IF NOT EXISTS outage_ports_pending ON outage_ports(before_checked, outage_id);
  `);
  // Additive upgrade preserves every existing POP, channel and interface link.
  const columns = new Set((db.prepare("PRAGMA table_info(links)").all() as { name: string }[]).map((c) => c.name));
  if (!columns.has("monitor_kind")) db.exec("ALTER TABLE links ADD COLUMN monitor_kind TEXT NOT NULL DEFAULT 'interface'");
  if (!columns.has("notes")) db.exec("ALTER TABLE links ADD COLUMN notes TEXT NOT NULL DEFAULT ''");
  if (!columns.has("rx_items")) db.exec("ALTER TABLE links ADD COLUMN rx_items TEXT NOT NULL DEFAULT ''");
  if (!columns.has("optical_down_value")) db.exec("ALTER TABLE links ADD COLUMN optical_down_value TEXT NOT NULL DEFAULT ''");
  // Channels registered before this column were typed in by the admin, so they count as confirmed.
  const channelColumns = new Set((db.prepare("PRAGMA table_info(channels)").all() as { name: string }[]).map((c) => c.name));
  if (!channelColumns.has("confirmed")) db.exec("ALTER TABLE channels ADD COLUMN confirmed INTEGER NOT NULL DEFAULT 1");
  if (!channelColumns.has("notes")) db.exec("ALTER TABLE channels ADD COLUMN notes TEXT NOT NULL DEFAULT ''");
  const outageSchema = new Set((db.prepare("PRAGMA table_info(outages)").all() as { name: string }[]).map((c) => c.name));
  if (!outageSchema.has("detected_start_at")) db.exec("ALTER TABLE outages ADD COLUMN detected_start_at INTEGER");
  if (!outageSchema.has("detected_recovery_at")) db.exec("ALTER TABLE outages ADD COLUMN detected_recovery_at INTEGER");
  if (!outageSchema.has("start_eventid")) db.exec("ALTER TABLE outages ADD COLUMN start_eventid TEXT NOT NULL DEFAULT ''");
  if (!outageSchema.has("recovery_eventid")) db.exec("ALTER TABLE outages ADD COLUMN recovery_eventid TEXT NOT NULL DEFAULT ''");
  if (!outageSchema.has("events_checked")) db.exec("ALTER TABLE outages ADD COLUMN events_checked INTEGER NOT NULL DEFAULT 0");
  // Ports whose limit was never reported (0) were skipped by the old history search; look again once per start.
  db.exec("UPDATE outage_ports SET before_checked=0 WHERE threshold=0 AND before_rx IS NULL");
  // One-time recheck: switch recent references from last stable Rx to maximum Rx.
  // Limited to the last 7 days so an expired Zabbix history cannot erase an older saved reading.
  const version = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
  if (version < 2) {
    const since = Math.floor(Date.now() / 1000) - 7 * 24 * 60 * 60;
    db.prepare(`UPDATE outage_ports SET before_checked=0
      WHERE outage_id IN (SELECT id FROM outages WHERE started_at >= ?)`).run(since);
    db.prepare("UPDATE outages SET before_checked=0 WHERE started_at >= ?").run(since);
    db.exec("PRAGMA user_version = 2");
  }
  applyDefaultLinkNotes(db);
  const count = (db.prepare("SELECT COUNT(*) AS n FROM pops").get() as { n: number }).n;
  if (count === 0 && process.env["SEED_DEMO"] !== "0") seed(db);
  return db;
}

/** Applies confirmed repair notes while preserving existing observations. */
export function applyDefaultLinkNotes(db: Db) {
  db.exec(`
    UPDATE links SET notes = 'Reparo LEAR'
    WHERE TRIM(notes) = ''
      AND ((from_pop IN (SELECT id FROM pops WHERE name = 'padtec-euclides') AND to_pop IN (SELECT id FROM pops WHERE name = 'padtec-bendego'))
        OR (from_pop IN (SELECT id FROM pops WHERE name = 'padtec-bendego') AND to_pop IN (SELECT id FROM pops WHERE name = 'padtec-euclides')))
  `);
  const voanetPairs = [
    ["padtec-telxius", "padtec-candeias"],
    ["padtec-telxius", "padtec-fsa"],
    ["dci-datacom-telxius", "dci-datacom-fsa"],
    ["dci-datacom-thome", "dci-datacom-vtal1"],
    ["sw-telxius1", "sw-fsa1"],
  ];
  const addVoanet = db.prepare(`
    UPDATE links SET notes = CASE WHEN TRIM(notes) = '' THEN 'Reparo Voanet'
      ELSE notes || ' · Reparo Voanet' END
    WHERE INSTR(LOWER(notes), 'reparo voanet') = 0
      AND ((from_pop IN (SELECT id FROM pops WHERE name = ?) AND to_pop IN (SELECT id FROM pops WHERE name = ?))
        OR (from_pop IN (SELECT id FROM pops WHERE name = ?) AND to_pop IN (SELECT id FROM pops WHERE name = ?)))
  `);
  for (const [a, b] of voanetPairs) addVoanet.run(a, b, b, a);
}

// Demo data (fictional) so the map is not empty on first run. Disable with SEED_DEMO=0.
function seed(db: Db) {
  const pops: [string, string, number, number][] = [
    ["POP-SSA-01", "Salvador", -12.9714, -38.5014],
    ["POP-FSA-01", "Feira de Santana", -12.2664, -38.9663],
    ["POP-VDC-01", "Vitória da Conquista", -14.8615, -40.8442],
    ["POP-ITB-01", "Itabuna", -14.7876, -39.2781],
    ["POP-JZR-01", "Juazeiro", -9.4167, -40.5033],
  ];
  const ins = db.prepare("INSERT INTO pops (name, city, lat, lng) VALUES (?, ?, ?, ?)");
  for (const p of pops) ins.run(...p);
  const link = db.prepare("INSERT INTO links (from_pop, to_pop, distance_km) VALUES (?, ?, ?)");
  link.run(1, 2, 108);
  link.run(2, 3, 380);
  link.run(1, 4, 430);
  link.run(4, 3, 190);
  link.run(2, 5, 410);
  db.prepare("INSERT INTO channels (name, primary_path, secondary_path) VALUES (?, ?, ?)").run(
    "CH-01 SSA-VDC",
    "[1,2,3]",
    "[1,4,3]",
  );
}
