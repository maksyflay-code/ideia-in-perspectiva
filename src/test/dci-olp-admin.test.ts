import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/server/db.server";
import type { DciOlpItem } from "@/lib/dci-olp";
import { queryZabbix } from "@/server/zabbix.server";
import { registerJacobinaIrece, reviewDciOlp, saveDciOlp } from "@/server/dci-olp.server";

vi.mock("@/server/zabbix.server", () => ({ queryZabbix: vi.fn() }));
const host = "dci-datacom-jacobina";
let items: DciOlpItem[];
const item = (id: string, line: number, field = "SignalStatus", value = "2"): DciOlpItem => ({ itemid: id, key_: `dwdmDMOS.olp.line${line}${field}[1,5,1]`, name: `OLP: olp-1/5/1 - IRECE-CH31 - ${field}`, lastvalue: value, lastclock: String(Math.floor(Date.now() / 1000)), status: "0", state: "0", hosts: [{ host }] });
async function database() {
  const name = "node:sqlite";
  const { DatabaseSync } = await import(/* @vite-ignore */ name) as typeof import("node:sqlite");
  const d = new DatabaseSync(":memory:");
  d.exec(`CREATE TABLE pops(id INTEGER,name TEXT); INSERT INTO pops VALUES(1,'dci-datacom-jacobina'),(2,'dci-datacom-irece'),(3,'dci-datacom-bonfim');
    CREATE TABLE links(id INTEGER PRIMARY KEY AUTOINCREMENT,from_pop INTEGER,to_pop INTEGER,distance_km REAL DEFAULT 0,zabbix_host TEXT DEFAULT '',zabbix_item TEXT DEFAULT '',monitor_kind TEXT DEFAULT 'interface',optical_down_value TEXT DEFAULT '',notes TEXT DEFAULT '',rx_items TEXT DEFAULT '');
    CREATE TABLE outages(id INTEGER,link_id INTEGER,started_at INTEGER,recovered_at INTEGER,message TEXT); INSERT INTO outages VALUES(10,99,100,200,'reparo encerrado');`);
  return d;
}
beforeEach(() => {
  items = [item("194622", 1), item("194626", 2, "SignalStatus", "1"), item("194620", 1, "InputPower", "-40"), item("194624", 2, "InputPower", "-1.78")];
  vi.mocked(queryZabbix).mockReset().mockImplementation(async (method, input) => {
    const p = input as { itemids?: string[]; filter?: { key_?: string | string[] }; search?: unknown };
    if (method === "host.get") return [{ hostid: "1", host }, { hostid: "2", host: "eci-fsa" }];
    if (p.itemids) return items.filter((i) => p.itemids?.includes(i.itemid));
    if (p.filter?.key_) return items.filter((i) => Array.isArray(p.filter?.key_) ? p.filter.key_.includes(i.key_) : p.filter?.key_ === i.key_);
    return items;
  });
});

describe("Botão e revisão OLP DCI no Admin", () => {
  it("cadastra somente Line 1, valida o item atual e não duplica ao clicar novamente", async () => {
    const d = await database();
    try {
      expect(await registerJacobinaIrece(d as Db)).toMatchObject({ created: true });
      expect(d.prepare("SELECT * FROM links").all()).toMatchObject([{ from_pop: 1, to_pop: 2, zabbix_host: host, zabbix_item: "194622", monitor_kind: "interface", distance_km: 0, notes: "Line 1 · OLP 1/5/1" }]);
      expect(await registerJacobinaIrece(d as Db)).toMatchObject({ created: false });
      expect(d.prepare("SELECT COUNT(*) AS n FROM links").get()).toMatchObject({ n: 1 });
    } finally { d.close(); }
  });
  it.each(["missing-pop", "duplicate-pop", "stale", "unsupported", "wrong-destination"])("não escreve quando a validação falha: %s", async (reason) => {
    const d = await database();
    try {
      if (reason === "missing-pop") d.exec("DELETE FROM pops WHERE id=2");
      if (reason === "duplicate-pop") d.exec("INSERT INTO pops VALUES(4,'dci-datacom-jacobina')");
      if (reason === "stale") items[0]!.lastclock = "1";
      if (reason === "unsupported") items[0]!.state = "1";
      if (reason === "wrong-destination") items[0]!.name = "OLP: olp-1/5/1 - BONFIM-CH31 - Estado";
      await expect(registerJacobinaIrece(d as Db)).rejects.toThrow();
      expect(d.prepare("SELECT COUNT(*) AS n FROM links").get()).toMatchObject({ n: 0 });
    } finally { d.close(); }
  });
  it("não toma outro cabo entre Jacobina e Irecê nem modifica reparo encerrado", async () => {
    const d = await database();
    try {
      d.exec("INSERT INTO links(id,from_pop,to_pop,zabbix_item,notes) VALUES(99,1,2,'999','Outro cabo')");
      const before = d.prepare("SELECT * FROM links").all(), history = d.prepare("SELECT * FROM outages").all();
      await expect(registerJacobinaIrece(d as Db)).rejects.toThrow("outro cabo");
      expect(d.prepare("SELECT * FROM links").all()).toEqual(before);
      expect(d.prepare("SELECT * FROM outages").all()).toEqual(history);
    } finally { d.close(); }
  });
  it("revisão somente leitura lista as duas Lines e os IDs antigos ausentes, sem incluir OSC/OTN", async () => {
    const d = await database();
    try {
      d.exec("INSERT INTO links(id,from_pop,to_pop,zabbix_host,zabbix_item,monitor_kind,notes) VALUES(99,1,2,'dci-datacom-jacobina','999,998','olp_power','Line 1'),(100,1,3,'dci-datacom-jacobina','777','interface','OSC');");
      items.push({ ...item("888", 1), key_: "dwdmDMOS.otn.operStatus[1,2,1]" });
      const before = d.prepare("SELECT * FROM links").all();
      const result = await reviewDciOlp(d as Db);
      expect(result.rows.map((r) => [r.line, r.status.state, r.rxItemId, r.rx])).toEqual([["1", "down", "194620", -40], ["2", "up", "194624", -1.78]]);
      expect(result.missing.map((l) => [l.linkId, l.missingIds])).toEqual([[99, ["999", "998"]]]);
      expect(d.prepare("SELECT * FROM links").all()).toEqual(before);
    } finally { d.close(); }
  });
  it("salva duas Lines em cabos distintos após escolha explícita e preserva a Line 1", async () => {
    const d = await database();
    try {
      await registerJacobinaIrece(d as Db);
      const first = d.prepare("SELECT * FROM links").all();
      await saveDciOlp(d as Db, { host, itemId: "194626", toPop: 2 });
      expect(d.prepare("SELECT * FROM links WHERE id=1").all()).toEqual(first);
      expect(d.prepare("SELECT id,zabbix_item FROM links ORDER BY id").all()).toEqual([{ id: 1, zabbix_item: "194622" }, { id: 2, zabbix_item: "194626" }]);
    } finally { d.close(); }
  });
  it("corrige somente o cabo escolhido com item antigo, preservando notas, distância e histórico", async () => {
    const d = await database();
    try {
      d.exec("INSERT INTO links(id,from_pop,to_pop,zabbix_host,zabbix_item,monitor_kind,notes,distance_km) VALUES(99,1,2,'dci-datacom-jacobina','999,998','olp_power','Line 1 · Reparo já informado',100),(100,1,2,'dci-datacom-jacobina','997,996','olp_power','Line 2',200)");
      const other = d.prepare("SELECT * FROM links WHERE id=100").all(), history = d.prepare("SELECT * FROM outages").all();
      await saveDciOlp(d as Db, { host, itemId: "194622", toPop: 2, linkId: 99 });
      expect(d.prepare("SELECT * FROM links WHERE id=99").get()).toMatchObject({ zabbix_item: "194622", monitor_kind: "interface", notes: "Line 1 · Reparo já informado", distance_km: 100 });
      expect(d.prepare("SELECT * FROM links WHERE id=100").all()).toEqual(other);
      expect(d.prepare("SELECT * FROM outages").all()).toEqual(history);
    } finally { d.close(); }
  });
  it("recusa potência como estado, host errado, cabo de outra ponta e Rx físico antigo confirmado", async () => {
    const d = await database();
    try {
      await expect(saveDciOlp(d as Db, { host, itemId: "194620", toPop: 2 })).rejects.toThrow("Estado do sinal");
      await expect(saveDciOlp(d as Db, { host: "dci-datacom-irece", itemId: "194622", toPop: 1 })).rejects.toThrow("Item não encontrado");
      d.exec("INSERT INTO links(id,from_pop,to_pop,rx_items) VALUES(99,1,3,'old-rx')");
      await expect(saveDciOlp(d as Db, { host, itemId: "194622", toPop: 2, linkId: 99 })).rejects.toThrow("não pertence");
      d.exec("UPDATE links SET to_pop=2 WHERE id=99");
      await expect(saveDciOlp(d as Db, { host, itemId: "194622", toPop: 2, linkId: 99 })).rejects.toThrow("Rx físicos confirmados");
      expect(d.prepare("SELECT zabbix_item,rx_items FROM links WHERE id=99").get()).toEqual({ zabbix_item: "", rx_items: "old-rx" });
    } finally { d.close(); }
  });
});