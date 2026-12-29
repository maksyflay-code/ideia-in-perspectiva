import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("Conferência somente leitura dos itens DWDM", () => {
  it("distingue o Rx atual da referência e compara IDs sem modificar o cadastro", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dwdm-inventory-")), path = join(dir, "mapa.db");
    execFileSync(process.execPath, ["--input-type=module", "-e", `
      import { DatabaseSync } from 'node:sqlite';
      const db = new DatabaseSync(process.argv[1]);
      db.exec("CREATE TABLE pops(id INTEGER,name TEXT); CREATE TABLE links(id INTEGER,from_pop INTEGER,to_pop INTEGER,zabbix_host TEXT,zabbix_item TEXT,monitor_kind TEXT); INSERT INTO pops VALUES(1,'eci-fsa'),(2,'eci-riachao'); INSERT INTO links VALUES(1,1,2,'eci-fsa','999','interface');");
      db.close();
    `, path]);
    const before = await readFile(path), calls: string[] = [];
    const server = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      const { method, params } = JSON.parse(body);
      calls.push(method);
      const now = String(Math.floor(Date.now() / 1000));
      const item = (itemid: string, key_: string) => ({ itemid, hostid: "1", name: itemid === "11" ? "Rx real" : "Referência", key_, units: "dBm", lastvalue: "-20", lastclock: now, status: "0", state: "0" });
      const result = method === "user.login" ? "test-session" : method === "host.get" ? [{ hostid: "1", host: "eci-fsa", status: "0" }] : method === "item.get" && params.hostids ? [item("11", "dwdmECI.osc.rxPower[u0,0]"), item("12", "dwdmECI.osc.rxPowerReference[u0,0]")] : [];
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const port = (server.address() as AddressInfo).port;
      const env = { ...process.env, ZABBIX_URL: `http://127.0.0.1:${port}`, ZABBIX_USER: "test-user", ZABBIX_PASSWORD: "test-password", DATABASE_PATH: path, INVENTARIO_ONLY: "0" };
      const { stdout } = await promisify(execFile)(process.execPath, ["scripts/diagnostico-itens-dwdm.mjs"], { env });
      expect(stdout).toContain("11 | Rx real");
      expect(stdout).not.toContain("12 | Referência");
      expect(stdout).toContain("ITEM 999: ausente ou não acessível");
      expect(stdout).not.toContain("test-password");
      expect(await readFile(path)).toEqual(before);
      expect(calls).toEqual(["user.login", "host.get", "item.get", "item.get", "user.logout"]);
      const inventory = await promisify(execFile)(process.execPath, ["scripts/diagnostico-itens-dwdm.mjs"], { env: { ...env, INVENTARIO_ONLY: "1", DATABASE_PATH: join(dir, "does-not-exist.db") } });
      expect(inventory.stdout).toContain("1 hosts acessíveis");
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      await rm(dir, { recursive: true, force: true });
    }
  });
});