import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/server/db.server";
import { listOpticalItems, queryZabbix } from "@/server/zabbix.server";
import { applySobralCorrections } from "@/server/sobral-correction.server";

vi.mock("@/server/zabbix.server", () => ({ listOpticalItems: vi.fn(), queryZabbix: vi.fn() }));

const now = Math.floor(Date.now() / 1000);
const optical = (itemid: string, line: "1" | "2") => ({
  itemid, name: `POP: SOBRAL - TM800G-LT#1317 - Alarm Loss (Line ${line})`,
  key_: `cardPart2702_alarmLossLine${line}.[1317]`, lastvalue: "0", lastclock: String(now),
  status: "0", state: "0", hosts: [{ host: "Padtec - Servidor" }], valuemap: { mappings: [] },
});

async function database() {
  const moduleName = "node:sqlite";
  const { DatabaseSync } = await import(/* @vite-ignore */ moduleName) as typeof import("node:sqlite");
  const d = new DatabaseSync(":memory:");
  d.exec(`CREATE TABLE pops(id INTEGER,name TEXT);
    CREATE TABLE links(id INTEGER PRIMARY KEY,from_pop INTEGER,to_pop INTEGER,distance_km REAL,
      zabbix_host TEXT,zabbix_item TEXT,monitor_kind TEXT,optical_down_value TEXT,rx_items TEXT,notes TEXT);
    INSERT INTO pops VALUES(1,'sw-juazeiro'),(2,'sw-picos'),(3,'padtec-caninde'),(4,'padtec-sobral'),(5,'padtec-globenet');
    INSERT INTO links VALUES
      (35,1,2,100,'sw-juazeiro','169044','interface','','11,12','rota A'),
      (208,3,4,200,'Padtec - Servidor','157291','padtec_loss','1','991','rota B'),
      (209,4,5,300,'Padtec - Servidor','157292','padtec_loss','1','','rota C');`);
  return d;
}

beforeEach(() => {
  vi.mocked(queryZabbix).mockReset().mockResolvedValue([{
    itemid: "188252", name: "Interface lag-4 - LAG-PICOS: Operational status",
    key_: "net.if.status[ifOperStatus.83886084]", lastvalue: "1", lastclock: String(now),
    status: "0", state: "0", hosts: [{ host: "sw-juazeiro" }],
  }]);
  vi.mocked(listOpticalItems).mockReset().mockResolvedValue([optical("141615", "1"), optical("141621", "2")]);
});

describe("Correção do novo TM de Sobral e LAG de Picos", () => {
  it("atualiza os três enlaces, preserva distâncias/Rx/notas e não repete alterações", async () => {
    const d = await database();
    expect(await applySobralCorrections(d as unknown as Db)).toEqual({ updated: 3, unchanged: 0 });
    expect(d.prepare("SELECT * FROM links WHERE id=35").get()).toMatchObject({ zabbix_item: "188252", distance_km: 100, rx_items: "11,12", notes: "rota A" });
    expect(d.prepare("SELECT * FROM links WHERE id=208").get()).toMatchObject({ zabbix_item: "141615", distance_km: 200, rx_items: "991", notes: "rota B" });
    expect(d.prepare("SELECT * FROM links WHERE id=209").get()).toMatchObject({ zabbix_item: "141621", distance_km: 300, optical_down_value: "1", notes: "rota C" });
    expect(await applySobralCorrections(d as unknown as Db)).toEqual({ updated: 0, unchanged: 3 });
    d.close();
  });

  it("não altera nada quando falta um alarme novo válido", async () => {
    const d = await database();
    vi.mocked(listOpticalItems).mockResolvedValue([optical("141615", "1")]);
    await expect(applySobralCorrections(d as unknown as Db)).rejects.toThrow("141621");
    expect(d.prepare("SELECT zabbix_item FROM links WHERE id=35").get()).toMatchObject({ zabbix_item: "169044" });
    expect(d.prepare("SELECT zabbix_item FROM links WHERE id=208").get()).toMatchObject({ zabbix_item: "157291" });
    d.close();
  });

  it("não substitui uma configuração diferente da revisada", async () => {
    const d = await database();
    d.prepare("UPDATE links SET zabbix_item='999999' WHERE id=208").run();
    await expect(applySobralCorrections(d as unknown as Db)).rejects.toThrow("revise manualmente");
    expect(d.prepare("SELECT zabbix_item FROM links WHERE id=35").get()).toMatchObject({ zabbix_item: "169044" });
    expect(d.prepare("SELECT zabbix_item FROM links WHERE id=209").get()).toMatchObject({ zabbix_item: "157292" });
    d.close();
  });

  it("encontra Fortaleza mesmo com outra grafia do ponto e ignora os demais vizinhos de Sobral", async () => {
    const d = await database();
    d.exec("UPDATE pops SET name='padtec-fortaleza-(globenet)' WHERE id=5; INSERT INTO pops VALUES(6,'padtec-camocim'); INSERT INTO links VALUES(300,4,6,10,'','','interface','','','');");
    expect(await applySobralCorrections(d as unknown as Db)).toEqual({ updated: 3, unchanged: 0 });
    expect(d.prepare("SELECT zabbix_item FROM links WHERE id=209").get()).toMatchObject({ zabbix_item: "141621" });
    expect(d.prepare("SELECT zabbix_item FROM links WHERE id=300").get()).toMatchObject({ zabbix_item: "" });
    d.close();
  });

  it("lista as ligações de Sobral quando não reconhece o trecho de Fortaleza", async () => {
    const d = await database();
    d.exec("UPDATE pops SET name='padtec-tecto' WHERE id=5");
    await expect(applySobralCorrections(d as unknown as Db)).rejects.toThrow("padtec-tecto (item 157292)");
    expect(d.prepare("SELECT zabbix_item FROM links WHERE id=35").get()).toMatchObject({ zabbix_item: "169044" });
    d.close();
  });

  it("recusa LAG sem leitura atual antes de abrir a transação", async () => {
    const d = await database();
    vi.mocked(queryZabbix).mockResolvedValue([]);
    await expect(applySobralCorrections(d as unknown as Db)).rejects.toThrow("LAG-PICOS");
    expect(d.prepare("SELECT count(*) n FROM links WHERE zabbix_item IN ('188252','141615','141621')").get()).toMatchObject({ n: 0 });
    d.close();
  });
});
