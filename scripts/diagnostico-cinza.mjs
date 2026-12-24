// Diagnóstico somente leitura das linhas cinzas (SQLite + Zabbix). Não altera nada.
// Uso na VM: docker compose exec -T -e BUSCA=eci mapa-dwdm node --input-type=module - < scripts/diagnostico-cinza.mjs
import { DatabaseSync } from "node:sqlite";
const busca = (process.env.BUSCA || "eci").toLowerCase();
const db = new DatabaseSync(process.env.DATABASE_PATH || "/data/mapa.db");
const links = db.prepare(`SELECT l.*, a.name AS a_name, b.name AS b_name FROM links l
  JOIN pops a ON a.id=l.from_pop JOIN pops b ON b.id=l.to_pop`).all()
  .filter((l) => `${l.a_name} ${l.b_name}`.toLowerCase().includes(busca));
const base = (process.env.ZABBIX_URL || "").replace(/\/+$/, "") + "/api_jsonrpc.php";
let token = null;
async function rpc(method, params) {
  const res = await fetch(base, { method: "POST",
    headers: { "Content-Type": "application/json-rpc", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", method, params, id: 1 }) });
  const j = await res.json();
  if (j.error) throw new Error(j.error.data || j.error.message);
  return j.result;
}
token = await rpc("user.login", { username: process.env.ZABBIX_USER, password: process.env.ZABBIX_PASSWORD });
const now = Math.floor(Date.now() / 1000);
const vistos = new Set();
console.log(`Ligações encontradas: ${links.length} | agora=${new Date(now * 1000).toISOString()}`);
for (const l of links) {
  console.log(`\n=== Ligação ${l.id}: ${l.a_name} <-> ${l.b_name} | tipo=${l.monitor_kind || "-"} | host=${l.zabbix_host || "-"} | itens=${l.zabbix_item || "-"}`);
  for (const host of new Set([l.zabbix_host, l.a_name, l.b_name].filter(Boolean))) {
    if (vistos.has(host)) continue;
    vistos.add(host);
    const atuais = await rpc("item.get", { output: ["itemid", "name", "key_", "lastvalue", "lastclock", "status", "state"], host, search: { key_: ["ifOperStatus", "dwdmECI.osc.operStatus"] }, searchByAny: true });
    console.log(`  --- itens de estado atuais em ${host}: ${atuais.length}`);
    for (const i of atuais.filter((x) => /osc/i.test(x.name))) console.log(`      ${i.itemid} | ${i.name} | ${i.key_} | valor=${i.lastvalue} | idade=${Number(i.lastclock) > 0 ? now - Number(i.lastclock) + "s" : "nunca"} | habilitado=${i.status === "0"} | suportado=${i.state === "0"}`);
  }
  const ids = String(l.zabbix_item || "").split(/[,;\s]+/).filter((s) => /^\d+$/.test(s));
  if (!ids.length) { console.log("  SEM MONITORAMENTO CADASTRADO (cinza por não ter item)"); continue; }
  const items = await rpc("item.get", { output: ["itemid", "name", "key_", "lastvalue", "lastclock", "status", "state", "error", "delay"], itemids: ids, selectHosts: ["host", "status"] });
  for (const id of ids) {
    const i = items.find((x) => x.itemid === id);
    if (!i) { console.log(`  ITEM ${id} NÃO EXISTE MAIS NO ZABBIX`); continue; }
    const idade = Number(i.lastclock) > 0 ? now - Number(i.lastclock) : null;
    console.log(`  item ${id} | host=${i.hosts?.[0]?.host} (status ${i.hosts?.[0]?.status}) | ${i.name} | ${i.key_}`);
    console.log(`    valor=${i.lastvalue} | idade=${idade === null ? "nunca coletou" : idade + "s"} | intervalo=${i.delay} | habilitado=${i.status === "0"} | suportado=${i.state === "0"}${i.error ? " | erro=" + i.error : ""}`);
  }
}

// Equipamentos que existem hoje no Zabbix com o termo buscado, e os itens OSC de cada um (qualquer chave).
const hosts = await rpc("host.get", { output: ["hostid", "host", "name", "status"], search: { host: busca, name: busca }, searchByAny: true });
console.log(`\n##### EQUIPAMENTOS NO ZABBIX COM "${busca}": ${hosts.length}`);
for (const h of hosts) {
  const todos = await rpc("item.get", { output: ["itemid", "name", "key_", "lastvalue", "lastclock", "status", "state"], hostids: [h.hostid] });
  const osc = todos.filter((i) => /osc/i.test(`${i.name} ${i.key_}`));
  console.log(`\n### ${h.host} | nome visível=${h.name} | habilitado=${h.status === "0"} | itens=${todos.length} | itens OSC=${osc.length}`);
  for (const i of osc) console.log(`  ${i.itemid} | ${i.name} | ${i.key_} | valor=${i.lastvalue} | idade=${Number(i.lastclock) > 0 ? now - Number(i.lastclock) + "s" : "nunca"} | habilitado=${i.status === "0"} | suportado=${i.state === "0"}`);
  if (!osc.length) for (const i of todos.slice(0, 15)) console.log(`  (amostra) ${i.itemid} | ${i.name} | ${i.key_} | valor=${i.lastvalue}`);
}
