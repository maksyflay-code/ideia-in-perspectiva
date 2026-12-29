// Somente leitura: identifica o monitor salvo, as portas Rx e o histórico gravado.
// Não associa SFPs por proximidade nem altera status, cadastro ou reparos.
import { DatabaseSync } from "node:sqlite";

const norm = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const db = new DatabaseSync(process.env.DATABASE_PATH || "./data/mapa.db", { readOnly: true });
const pops = db.prepare("SELECT id,name,city FROM pops").all();
const selected = pops.filter((p) => /cicero|lagarto/.test(norm(`${p.name} ${p.city}`)));
console.log("PONTOS", JSON.stringify(selected, null, 2));
const links = db.prepare("SELECT * FROM links").all().filter((l) => {
  const a = pops.find((p) => p.id === l.from_pop), b = pops.find((p) => p.id === l.to_pop);
  return a && b && /cicero/.test(norm(`${a.name} ${a.city} ${b.name} ${b.city}`))
    && /lagarto/.test(norm(`${a.name} ${a.city} ${b.name} ${b.city}`));
});
console.log("LIGAÇÕES", JSON.stringify(links, null, 2));
for (const l of links) {
  const outages = db.prepare("SELECT id,link_id,started_at,recovered_at,rx_itemid,host,port,before_rx,after_rx FROM outages WHERE link_id=? ORDER BY id DESC LIMIT 3").all(l.id);
  console.log("REPAROS", JSON.stringify(outages, null, 2));
  for (const o of outages) console.log("PORTAS GRAVADAS", JSON.stringify(db.prepare("SELECT rx_itemid,host,port,before_rx,after_rx FROM outage_ports WHERE outage_id=?").all(o.id), null, 2));
}
db.close();

const url = (process.env.ZABBIX_URL || "").replace(/\/+$/, "").replace(/\/api_jsonrpc\.php$/, "") + "/api_jsonrpc.php";
const username = process.env.ZABBIX_USER, password = process.env.ZABBIX_PASSWORD;
if (!process.env.ZABBIX_URL || !username || !password) throw new Error("Zabbix não configurado no container");
let token;
async function rpc(method, params) {
  const res = await fetch(url, {
    method: "POST", headers: { "Content-Type": "application/json-rpc", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", method, params, id: 1 }), signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`Zabbix HTTP ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(`Consulta ${method} recusada: ${body.error.message}`);
  return body.result;
}
token = await rpc("user.login", { username, password });
try {
  const hosts = await rpc("host.get", { output: ["hostid", "host"], filter: { host: ["Padtec - Servidor"] } });
  if (!hosts.length) throw new Error("Host Padtec - Servidor não encontrado");
  const output = ["itemid", "hostid", "name", "key_", "lastvalue", "lastclock", "status", "state", "value_type"];
  const ids = [...new Set(links.flatMap((l) => String(l.zabbix_item || "").split(",").map((id) => id.trim()).filter((id) => /^\d+$/.test(id))))];
  const saved = ids.length ? await rpc("item.get", { output, itemids: ids, selectHosts: ["host"] }) : [];
  console.log("ITENS MONITORADOS", JSON.stringify(saved, null, 2));
  for (const id of ids) if (!saved.some((i) => i.itemid === id)) console.log(`ITEM ${id}: não existe no Zabbix`);
  const items = await rpc("item.get", { output, hostids: hosts.map((h) => h.hostid), search: { name: ["CICERO", "LAGARTO"] }, searchByAny: true, sortfield: "name" });
  const candidates = items.filter((i) => /cicero|lagarto/.test(norm(i.name)) && /pin|rx|sfp|spvl|loss|line/i.test(`${i.name} ${i.key_}`));
  console.log("CANDIDATOS DAS DUAS PONTAS (a direção precisa ser confirmada)");
  const now = Math.floor(Date.now() / 1000);
  for (const i of candidates) console.log(`${i.itemid} | ${i.name} | ${i.key_} | valor=${i.lastvalue} | idade=${now - Number(i.lastclock)}s | habilitado=${i.status === "0"} | suportado=${i.state === "0"}`);
  console.log("Nenhuma alteração foi feita. Não escolher uma SFP apenas pelo nome do POP.");
} finally {
  await rpc("user.logout", {}).catch(() => {});
}