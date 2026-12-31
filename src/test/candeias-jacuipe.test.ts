import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../server/db.server";
import { CANDEIAS_JACUIPE_ALARM } from "../lib/padtec-rings";

const mocks = vi.hoisted(() => ({ live: vi.fn() }));
vi.mock("../server/zabbix.server", () => ({ listDwdmItems: vi.fn(), listOpticalItems: mocks.live }));
import { connectCandeiasJacuipe } from "../server/dwdm.server";

const liveItem = () => ({
  itemid: CANDEIAS_JACUIPE_ALARM.item,
  name: "POP: CANDEIAS - TMD400G-SD#775 - Alarm Loss (Line 2)",
  key_: CANDEIAS_JACUIPE_ALARM.key,
  lastvalue: "1",
  lastclock: String(Math.floor(Date.now() / 1000)),
  status: "0",
  state: "0",
  hosts: [{ host: "Padtec - Servidor" }],
  valuemap: { mappings: [] },
});

async function database() {
  const moduleName = "node:sqlite";
  const { DatabaseSync } = await import(/* @vite-ignore */ moduleName) as typeof import("node:sqlite");
  const d = new DatabaseSync(":memory:");
  d.exec(`CREATE TABLE pops(id INTEGER PRIMARY KEY,name TEXT);
    CREATE TABLE links(id INTEGER PRIMARY KEY AUTOINCREMENT,from_pop INTEGER,to_pop INTEGER,distance_km REAL DEFAULT 0,zabbix_host TEXT DEFAULT '',zabbix_item TEXT DEFAULT '',monitor_kind TEXT DEFAULT 'interface',optical_down_value TEXT DEFAULT '',notes TEXT DEFAULT '',rx_items TEXT DEFAULT '');
    CREATE TABLE outages(id INTEGER,link_id INTEGER,started_at INTEGER,recovered_at INTEGER,message TEXT);
    INSERT INTO pops VALUES(1,'padtec-candeias'),(2,'padtec-jacuipe');
    INSERT INTO links(id,from_pop,to_pop,distance_km,notes,rx_items) VALUES(171,1,2,37.5,'Observação preservada','999');
    INSERT INTO outages VALUES(10,171,100,200,'histórico preservado');`);
  return d;
}

beforeEach(() => mocks.live.mockReset().mockResolvedValue([liveItem()]));

describe("Religação Candeias × Jacuipe pela Line 2", () => {
  it("valida o alarme atual, preenche somente a ligação vazia e preserva cadastro e histórico", async () => {
    const d = await database();
    try {
      const history = d.prepare("SELECT * FROM outages").all();
      expect(await connectCandeiasJacuipe(d as unknown as Db)).toEqual({ added: 0, applied: 1, unchanged: 0 });
      expect(d.prepare("SELECT * FROM links WHERE id=171").get()).toMatchObject({
        zabbix_host: "Padtec - Servidor", zabbix_item: "162236", monitor_kind: "padtec_loss", optical_down_value: "1",
        distance_km: 37.5, notes: "Observação preservada", rx_items: "999",
      });
      expect(d.prepare("SELECT * FROM outages").all()).toEqual(history);
      expect(await connectCandeiasJacuipe(d as unknown as Db)).toEqual({ added: 0, applied: 0, unchanged: 1 });
      expect(d.prepare("SELECT COUNT(*) AS n FROM links").get()).toMatchObject({ n: 1 });
    } finally { d.close(); }
  });

  it.each(["missing", "stale", "wrong-name"])("não escreve quando a Line atual não é válida: %s", async (reason) => {
    const d = await database();
    try {
      if (reason === "missing") mocks.live.mockResolvedValue([]);
      else if (reason === "stale") mocks.live.mockResolvedValue([{ ...liveItem(), lastclock: "1" }]);
      else mocks.live.mockResolvedValue([{ ...liveItem(), name: "POP: CANDEIAS - TMD400G-SD#775 - Alarm Loss (Line 1)" }]);
      await expect(connectCandeiasJacuipe(d as unknown as Db)).rejects.toThrow();
      expect(d.prepare("SELECT zabbix_item FROM links WHERE id=171").get()).toEqual({ zabbix_item: "" });
    } finally { d.close(); }
  });

  it("não substitui outro monitoramento nem escolhe entre cabos duplicados", async () => {
    const d = await database();
    try {
      d.exec("UPDATE links SET zabbix_host='Padtec - Servidor',zabbix_item='999',monitor_kind='padtec_loss' WHERE id=171");
      await expect(connectCandeiasJacuipe(d as unknown as Db)).rejects.toThrow("outro monitoramento");
      expect(d.prepare("SELECT zabbix_item FROM links WHERE id=171").get()).toEqual({ zabbix_item: "999" });
      d.exec("UPDATE links SET zabbix_item='',zabbix_host='',monitor_kind='interface' WHERE id=171; INSERT INTO links(from_pop,to_pop) VALUES(2,1)");
      await expect(connectCandeiasJacuipe(d as unknown as Db)).rejects.toThrow("mais de um cabo");
      expect(d.prepare("SELECT zabbix_item FROM links WHERE id=171").get()).toEqual({ zabbix_item: "" });
    } finally { d.close(); }
  });

  it("cria a ligação somente quando as duas pontas existem e nenhuma foi cadastrada", async () => {
    const d = await database();
    try {
      d.exec("DELETE FROM links WHERE id=171");
      expect(await connectCandeiasJacuipe(d as unknown as Db)).toEqual({ added: 1, applied: 1, unchanged: 0 });
      expect(d.prepare("SELECT from_pop,to_pop,zabbix_item,monitor_kind FROM links").get()).toEqual({ from_pop: 1, to_pop: 2, zabbix_item: "162236", monitor_kind: "padtec_loss" });
    } finally { d.close(); }
  });
});
