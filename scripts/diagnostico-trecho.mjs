// Diagnóstico somente leitura de um trecho: cadastro do mapa, leitura atual, rompimentos gravados e alarmes ativos no Zabbix.
// Uso na VM: docker compose exec -T -e A=serrinha -e B=fsa,feira mapa-dwdm node --input-type=module - < scripts/diagnostico-trecho.mjs
import { DatabaseSync } from "node:sqlite";
const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const termos = (v, d) => (v || d).split(",").map((s) => norm(s.trim())).filter(Boolean);
const A = termos(process.env.A, "serrinha"), B = termos(process.env.B, "fsa,feira");
const tem = (txt, lista) => lista.some((t) => norm(txt).includes(t));
const db = new DatabaseSync(process.env.DATABASE_PATH || "/data/mapa.db", { readOnly: true });
const links = db.prepare(`SELECT l.*, a.name AS a_name, b.name AS b_name FROM links l
  JOIN pops a ON a.id=l.from_pop JOIN pops b ON b.id=l.to_pop`).all()
  .filter((l) => (tem(l.a_name, A) && tem(l.b_name, B)) || (tem(l.a_name, B) && tem(l.b_name, A)));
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
const now = Math.floor(Date.now() / 1000);
const quando = (c) => (Number(c) > 0 ? new Date(Number(c) * 1000).toISOString() + ` (há ${now - Number(c)}s)` : "nunca");
try {
  token = await rpc("user.login", { username: process.env.ZABBIX_USER, password: process.env.ZABBIX_PASSWORD });
  console.log(`Trecho ${A.join("/")} x ${B.join("/")} | ligações no mapa: ${links.length} | agora=${new Date(now * 1000).toISOString()}`);
  for (const l of links) {
    console.log(`\n=== Ligação ${l.id}: ${l.a_name} <-> ${l.b_name} | tipo=${l.monitor_kind || "-"} | host=${l.zabbix_host || "-"} | itens=${l.zabbix_item || "-"} | rx_items=${l.rx_items || "-"} | obs=${l.notes || "-"}`);
    const ids = String(l.zabbix_item || "").split(/[^0-9]+/).filter(Boolean);
    if (!ids.length) console.log("  SEM MONITORAMENTO CADASTRADO: este trecho nunca abre rompimento");
    else {
      const items = await rpc("item.get", { output: ["itemid", "name", "key_", "lastvalue", "lastclock", "status", "state", "error"], itemids: ids, selectHosts: ["host"], selectValueMap: "extend" });
      for (const id of ids) {
        const i = items.find((x) => x.itemid === id);
        if (!i) { console.log(`  ITEM ${id} NÃO EXISTE MAIS NO ZABBIX`); continue; }
        console.log(`  item ${id} | ${i.hosts?.[0]?.host} | ${i.name} | ${i.key_}`);
        console.log(`    valor=${i.lastvalue} | última leitura=${quando(i.lastclock)} | habilitado=${i.status === "0"} | suportado=${i.state === "0"}${i.error ? " | erro=" + i.error : ""}`);
        if (i.valuemap?.mappings?.length) console.log(`    significado: ${i.valuemap.mappings.map((m) => `${m.value}=${m.newvalue}`).join(", ")}`);
      }
    }
    const rows = db.prepare("SELECT id, started_at, recovered_at, message FROM outages WHERE link_id=? ORDER BY started_at DESC LIMIT 5").all(l.id);
    console.log(`  rompimentos gravados: ${rows.length}`);
    for (const r of rows) console.log(`    #${r.id} início=${quando(r.started_at)} | retorno=${r.recovered_at ? quando(r.recovered_at) : "ABERTO"} | ${r.message}`);
  }
  const trig = await rpc("trigger.get", { output: ["triggerid", "description", "lastchange", "priority"], filter: { value: 1 }, monitored: true,
    expandDescription: true, selectHosts: ["host"], selectItems: ["itemid", "name", "key_", "lastvalue", "lastclock"], sortfield: "lastchange", sortorder: "DESC" });
  const dwdm = /^(padtec|eci-|dci-)/i;
  const achados = trig.filter((t) => {
    const txt = `${t.hosts.map((h) => h.host).join(" ")} ${t.description}`;
    return (tem(txt, A) && tem(txt, B)) || (t.hosts.some((h) => dwdm.test(h.host)) && (tem(txt, A) || tem(txt, B)));
  });
  console.log(`\n##### ALARMES ATIVOS NO ZABBIX ligados ao trecho: ${achados.length}`);
  for (const t of achados.slice(0, 60)) {
    console.log(`\n* [${t.hosts.map((h) => h.host).join(",")}] ${t.description} | desde ${quando(t.lastchange)} | severidade=${t.priority}`);
    for (const i of t.items) console.log(`    item ${i.itemid} | ${i.name} | ${i.key_} | valor=${i.lastvalue} | última leitura=${quando(i.lastclock)}`);
  }
} finally {
  if (token) await rpc("user.logout", {}).catch(() => {});
}
