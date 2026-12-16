// Diagnóstico somente leitura de um rompimento/reparo (SQLite + Zabbix). Não altera nada.
// Uso na VM: docker exec -i -e BUSCA=vilanova mapa-dwdm node --input-type=module - < scripts/diagnostico-reparo.mjs
import { DatabaseSync } from "node:sqlite";
const busca = (process.env.BUSCA || "").toLowerCase();
const db = new DatabaseSync(process.env.DATABASE_PATH || "/data/mapa.db");
const fmt = (t) => (t ? new Date(t * 1000).toLocaleString("pt-BR", { timeZone: "America/Bahia" }) : "-");
const links = db.prepare(`SELECT l.*, a.name AS a_name, b.name AS b_name FROM links l
  JOIN pops a ON a.id=l.from_pop JOIN pops b ON b.id=l.to_pop`).all()
  .filter((l) => !busca || `${l.a_name} ${l.b_name}`.toLowerCase().includes(busca));
if (!links.length) { console.log("Nenhuma ligação encontrada para:", busca); process.exit(0); }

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
const prefix = (name) => { const i = name.lastIndexOf(":"); return (i > 0 ? name.slice(0, i) : name).trim().toLowerCase(); };

// Mostra o que o Zabbix realmente guardou, sem descartar zero, -40 ou valores abaixo do limite.
async function historicoBruto(item, outage, incluirDepois = false) {
  const common = { output: "extend", history: Number(item.value_type), itemids: [String(item.itemid)], sortfield: "clock", limit: 8 };
  const before = await rpc("history.get", { ...common, time_till: Number(outage.started_at), sortorder: "DESC" });
  console.log(`      Histórico bruto antes da falha (mais recentes primeiro): ${before.length ? "" : "vazio"}`);
  for (const h of before) console.log(`        ${fmt(h.clock)} | ${h.value} dBm`);
  if (incluirDepois && outage.recovered_at) {
    const after = await rpc("history.get", { ...common, time_from: Number(outage.recovered_at), sortorder: "ASC" });
    console.log(`      Histórico bruto depois do reparo (mais antigos primeiro): ${after.length ? "" : "vazio"}`);
    for (const h of after) console.log(`        ${fmt(h.clock)} | ${h.value} dBm`);
  }
}

for (const l of links) {
  console.log(`\n=== Ligação ${l.id}: ${l.a_name} <-> ${l.b_name} | tipo=${l.monitor_kind} | host=${l.zabbix_host} | itens=${l.zabbix_item}`);
  for (const o of db.prepare("SELECT * FROM outages WHERE link_id=? ORDER BY id DESC LIMIT 3").all(l.id)) {
    console.log(`  Rompimento ${o.id}: início ${fmt(o.started_at)} (evento ${o.start_eventid || "-"}), reparo ${fmt(o.recovered_at)} (evento ${o.recovery_eventid || "-"})`);
    console.log(`    rx_item=${o.rx_itemid || "-"} limite=${o.threshold} antes=${o.before_rx} (${fmt(o.before_clock)}) depois=${o.after_rx} (${fmt(o.after_clock)}) checado=${o.before_checked}`);
    for (const p of db.prepare("SELECT * FROM outage_ports WHERE outage_id=?").all(o.id)) {
      console.log(`    porta ${p.host} ${p.port} item=${p.rx_itemid}: limite=${p.threshold} antes=${p.before_rx} (${fmt(p.before_clock)}) depois=${p.after_rx} (${fmt(p.after_clock)}) checado=${p.before_checked}`);
      await historicoBruto({ itemid: p.rx_itemid, value_type: p.history_type }, o);
    }
  }
  const ids = l.zabbix_item.split(",").map((s) => s.trim()).filter((s) => /^\d+$/.test(s));
  if (!ids.length) { console.log("  Sem item de porta cadastrado"); continue; }
  const ports = await rpc("item.get", { output: ["itemid", "hostid", "name", "key_", "lastvalue"], itemids: ids, selectHosts: ["host"] });
  for (const p of ports) {
    console.log(`  Porta monitorada ${p.hosts?.[0]?.host} | ${p.name} | ${p.key_} | valor=${p.lastvalue} | prefixo="${prefix(p.name)}"`);
    if (l.monitor_kind === "padtec_loss" && /alarmLossLine/i.test(p.key_)) {
      const pinKey = p.key_.replace(/alarmLossLine/i, "pinLine").toLowerCase();
      const candidates = await rpc("item.get", {
        output: ["itemid", "name", "key_", "lastvalue", "lastclock", "value_type", "status", "state", "units"],
        hostids: [p.hostid], search: { key_: "pinLine" }, filter: { status: 0 },
      });
      const pins = candidates.filter((item) => item.key_.toLowerCase() === pinKey);
      console.log(`    Pin esperado pela mesma placa/Line: ${pinKey} | encontrados=${pins.length}`);
      for (const pin of pins) {
        console.log(`      ${pin.itemid} | ${pin.name} | valor=${pin.lastvalue}${pin.units ? " " + pin.units : ""} em ${fmt(Number(pin.lastclock))} | tipo=${pin.value_type} ativo=${pin.status === "0"} suportado=${pin.state === "0"}`);
        for (const o of db.prepare("SELECT * FROM outages WHERE link_id=? ORDER BY id DESC LIMIT 3").all(l.id))
          await historicoBruto(pin, o, true);
      }
    }
    const optical = await rpc("item.get", { output: ["itemid", "name", "key_", "lastvalue", "lastclock", "value_type", "status", "state"],
      hostids: [p.hostid], search: { key_: ["laneRxPower", "optMdlRxSignalLow", "RxPower", "rxpower"] }, searchByAny: true });
    const same = optical.filter((o) => prefix(o.name) === prefix(p.name));
    if (!same.length) {
      console.log("    NENHUM item óptico com o mesmo nome de porta. Itens ópticos do host (até 15):");
      for (const o of optical.slice(0, 15)) console.log(`      ${o.itemid} | ${o.name} | ${o.key_} | ${o.lastvalue}`);
    }
    for (const o of same) console.log(`    Óptico ${o.itemid} | ${o.name} | ${o.key_} | valor=${o.lastvalue} em ${fmt(Number(o.lastclock))} | tipo=${o.value_type} ativo=${o.status === "0"} suportado=${o.state === "0"}`);
  }
}
