import { describe, expect, it } from "vitest";
import { applyDefaultLinkNotes, type Db } from "@/server/db.server";

async function memoryDb(): Promise<Db> {
  const mod = "node:sqlite";
  const { DatabaseSync } = (await import(/* @vite-ignore */ mod)) as { DatabaseSync: new (p: string) => Db };
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE pops (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE links (id INTEGER PRIMARY KEY, from_pop INTEGER, to_pop INTEGER, notes TEXT NOT NULL DEFAULT '', zabbix_item TEXT, distance_km REAL);
    INSERT INTO pops VALUES (1,'padtec-telxius'),(2,'padtec-candeias'),
      (3,'dci-datacom-telxius'),(4,'dci-datacom-fsa'),(5,'dci-datacom-serrinha'),
      (6,'sw-telxius1'),(7,'sw-fsa1'),(8,'padtec-fsa'),
      (9,'dci-datacom-thome'),(10,'dci-datacom-vtal1');
  `);
  return db;
}

describe("Reparo Voanet", () => {
  it("anota Telxius–Candeias e Telxius–Feira nos dois sentidos sem alterar monitoramento ou outros trechos", async () => {
    const db = await memoryDb();
    db.exec(`INSERT INTO links VALUES
      (1,1,2,'','162221',42),(2,4,3,'Line 1','100',77),
      (3,3,5,'','200',60),(4,7,6,'','300',77),(5,8,1,'','400',77),
      (6,9,10,'','500',30);`);
    applyDefaultLinkNotes(db);
    expect(db.prepare("SELECT * FROM links ORDER BY id").all()).toEqual([
      { id: 1, from_pop: 1, to_pop: 2, notes: "Reparo Voanet", zabbix_item: "162221", distance_km: 42 },
      { id: 2, from_pop: 4, to_pop: 3, notes: "Line 1 · Reparo Voanet", zabbix_item: "100", distance_km: 77 },
      { id: 3, from_pop: 3, to_pop: 5, notes: "", zabbix_item: "200", distance_km: 60 },
      { id: 4, from_pop: 7, to_pop: 6, notes: "Reparo Voanet", zabbix_item: "300", distance_km: 77 },
      { id: 5, from_pop: 8, to_pop: 1, notes: "Reparo Voanet", zabbix_item: "400", distance_km: 77 },
      { id: 6, from_pop: 9, to_pop: 10, notes: "Reparo Voanet", zabbix_item: "500", distance_km: 30 },
    ]);
  });

  it("preserva observações existentes e não duplica a indicação a cada reinício", async () => {
    const db = await memoryDb();
    db.exec("INSERT INTO links VALUES (1,2,1,'Equipe local','162221',42),(2,3,4,'Line 2 · REPARO VOANET','100',77)");
    applyDefaultLinkNotes(db);
    applyDefaultLinkNotes(db);
    expect(db.prepare("SELECT notes FROM links ORDER BY id").all()).toEqual([
      { notes: "Equipe local · Reparo Voanet" }, { notes: "Line 2 · REPARO VOANET" },
    ]);
  });
});