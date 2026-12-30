import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("Diagnóstico de DCI fora de Rompimentos", () => {
  it("lista itens e regras OLP já recuperadas mesmo sem ligação cadastrada, sem gravar", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dci-diagnostic-")), path = join(dir, "mapa.db");
    execFileSync(process.execPath, ["--input-type=module", "-e", `
      import { DatabaseSync } from 'node:sqlite';
      const db = new DatabaseSync(process.argv[1]);
      db.exec("CREATE TABLE pops(id INTEGER,name TEXT); CREATE TABLE links(id INTEGER,from_pop INTEGER,to_pop INTEGER); CREATE TABLE outages(id INTEGER,link_id INTEGER,started_at INTEGER,recovered_at INTEGER,message TEXT);");
      db.close();
    `, path]);
    const before = await readFile(path), calls: string[] = [];
    const item = { itemid: "200", name: "OLP: olp-1/5/1 - IRECE-CH31 - Input Line 1", key_: "new.olp.input[1,5,1,1]", lastvalue: "-40", lastclock: String(Math.floor(Date.now() / 1000)), status: "0", state: "0", units: "dBm" };
    const server = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      const { method, params } = JSON.parse(body);
      calls.push(method);
      const result = method === "user.login" ? "test-session" : method === "host.get" ? [{ hostid: "1", host: "dci-datacom-jacobina", status: "0" }, { hostid: "2", host: "dci-datacom-outro", status: "0" }]
        : method === "item.get" ? [item]
        : method === "trigger.get" && params.hostids ? [{ triggerid: "300", description: "OLP: Falha de sinal na LINE 1", value: "0", expression: "{100}=1", functions: [{ functionid: "100", itemid: "200", function: "last" }], items: [item] }]
        : [];
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const port = (server.address() as AddressInfo).port;
      const { stdout } = await promisify(execFile)(process.execPath, ["scripts/diagnostico-trecho.mjs"], { env: { ...process.env, ZABBIX_URL: `http://127.0.0.1:${port}/api_jsonrpc.php`, ZABBIX_USER: "test-user", ZABBIX_PASSWORD: "test-password", DATABASE_PATH: path, A: "jacobina", B: "irece" } });
      expect(stdout).toContain("ligações no mapa: 0");
      expect(stdout).toContain("200 | OLP:");
      expect(stdout).toContain("new.olp.input[1,5,1,1]");
      expect(stdout).toContain("REGRA 300");
      expect(stdout).toContain("ativo=false");
      expect(stdout).not.toContain("HOST dci-datacom-outro");
      expect(stdout).not.toContain("test-password");
      expect(await readFile(path)).toEqual(before);
      expect(calls).toEqual(["user.login", "trigger.get", "host.get", "item.get", "trigger.get", "user.logout"]);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      await rm(dir, { recursive: true, force: true });
    }
  });
});