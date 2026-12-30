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
const base = (process.env.ZABBIX_URL || "").replace(/\/+$/, "").replace(/\/api_jsonrpc\.php$/, "") + "/api_jsonrpc.php";
let token = null;
async function rpc(method, params) {
  if (!["user.login", "user.logout", "host.get", "item.get", "trigger.get"].includes(method)) throw new Error("Consulta não permitida");
  const res = await fetch(base, { method: "POST",
    headers: { "Content-Type": "application/json-rpc", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", method, params, id: 1 }), signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`Zabbix HTTP ${res.status}`);
  const j = await res.json();
  if (j.error) throw new Error(`Consulta ${method} recusada: ${j.error.message || "erro Zabbix"}`);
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
        if (!i) { console.log(`  ITEM ${id} ausente ou não acessível à conta; conferir antes de substituir`); continue; }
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
  // Discover new OLP/OSC keys even when the saved IDs disappeared or the alarm already recovered.
  const hosts = (await rpc("host.get", { output: ["hostid", "host", "status"] }))
    .filter((h) => /^dci-datacom-/i.test(h.host) && (tem(h.host, A) || tem(h.host, B)));
  console.log(`\n##### DCI / OLP DAS PONTAS: ${hosts.length} hosts acessíveis`);
  for (const h of hosts) {
    console.log(`\nHOST ${h.host} | habilitado=${h.status === "0"}`);
    const items = await rpc("item.get", { output: ["itemid", "name", "key_", "description", "units", "value_type", "lastvalue", "lastclock", "status", "state", "error"], hostids: [h.hostid], selectValueMap: "extend" });
    const selected = items.filter((i) => /olp|line.protection|inputPowerLine|thresholdLine|mgmtOsc|dwdmDMOS\.(osc|otn)/i.test(`${i.key_} ${i.name}`));
    console.log(`  Itens ópticos: ${selected.length} (OTN e referências não provam rompimento físico)`);
    for (const i of selected) {
      console.log(`  ${i.itemid} | ${i.name} | ${i.key_} | valor=${i.lastvalue} ${i.units || ""} | última leitura=${quando(i.lastclock)} | habilitado=${i.status === "0"} | suportado=${i.state === "0"}`);
      if (i.description) console.log(`    descrição: ${i.description}`);
      if (i.error) console.log(`    erro de coleta: ${i.error}`);
      if (i.valuemap?.mappings?.length) console.log(`    significado: ${i.valuemap.mappings.map((m) => `${m.value}=${m.newvalue}`).join(", ")}`);
    }
    const triggers = await rpc("trigger.get", { output: ["triggerid", "description", "expression", "value", "lastchange"], hostids: [h.hostid], expandDescription: true, selectFunctions: "extend", selectItems: ["itemid", "name", "key_", "lastvalue", "lastclock"] });
    for (const t of triggers.filter((t) => /OLP|falha de sinal|OSC/i.test(t.description))) {
      console.log(`  REGRA ${t.triggerid} | ${t.description} | ativo=${t.value === "1"} | última mudança=${quando(t.lastchange)} | expressão=${t.expression}`);
      console.log(`    funções: ${JSON.stringify(t.functions || [])}`);
      for (const i of t.items || []) console.log(`    item ${i.itemid} | ${i.name} | ${i.key_} | valor=${i.lastvalue} | última leitura=${quando(i.lastclock)}`);
    }
  }
  console.log("\nNenhuma alteração feita no mapa ou no Zabbix. Cadastro, itens e regras devem ser conferidos antes de religar.");
} finally {
  db.close();
  if (token) await rpc("user.logout", {}).catch(() => {});
}
