// Somente leitura. Não religa trechos, não grava no SQLite e não altera o Zabbix.
// Na VM: docker compose exec -T mapa-dwdm node --input-type=module - < scripts/diagnostico-itens-dwdm.mjs
// INVENTARIO_ONLY=1 dispensa SQLite e lista apenas o inventário acessível à conta.
const base = (process.env.ZABBIX_URL || "").replace(/\/+$/, "").replace(/\/api_jsonrpc\.php$/, "");
if (!base || !process.env.ZABBIX_USER || !process.env.ZABBIX_PASSWORD) throw new Error("Configure o acesso ao Zabbix no ambiente da VM.");
const family = (host) => /^(eci-|dci-datacom-)/i.test(host) || host === "Padtec - Servidor";
const stateKey = /^(dwdm(?:ECI|DMOS)\.(?:osc|otn)\.operStatus\[|cardPart\d+_(?:alarmLossLine[12]|alarmDownSFP\d|alarmSpvlTimeout)\.\[)|ifOperStatus|mgmtOsc\.operStatus/i;
const rxKey = /^(dwdm(?:ECI|DMOS)\.(?:osc|otn)\.rxPower\[|cardPart\d+_(?:PinSFP\d|pinLine[12])\.\[)|apolloTrRxPower|inputPowerLine[12]/i;
let token;
async function rpc(method, params) {
  if (!["user.login", "user.logout", "host.get", "item.get"].includes(method)) throw new Error("Consulta não permitida.");
  const res = await fetch(`${base}/api_jsonrpc.php`, {
    method: "POST", headers: { "Content-Type": "application/json-rpc", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`Zabbix HTTP ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(`Consulta ${method} recusada: ${body.error.message}`);
  return body.result;
}
let links = [];
if (process.env.INVENTARIO_ONLY !== "1") {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(process.env.DATABASE_PATH || "/data/mapa.db", { readOnly: true });
  try {
    links = db.prepare(`SELECT l.id,l.zabbix_host,l.zabbix_item,l.monitor_kind,a.name AS a_name,b.name AS b_name
      FROM links l JOIN pops a ON a.id=l.from_pop JOIN pops b ON b.id=l.to_pop`).all()
      .filter((l) => /^(eci-|padtec-|dci-datacom-)/i.test(l.a_name) || /^(eci-|padtec-|dci-datacom-)/i.test(l.b_name));
  } finally { db.close(); }
}
try {
  token = await rpc("user.login", { username: process.env.ZABBIX_USER, password: process.env.ZABBIX_PASSWORD });
  const hosts = (await rpc("host.get", { output: ["hostid", "host", "status"] })).filter((h) => family(h.host));
  const items = [];
  for (let n = 0; n < hosts.length; n += 20) {
    items.push(...await rpc("item.get", {
      output: ["itemid", "hostid", "name", "key_", "units", "lastvalue", "lastclock", "status", "state"],
      hostids: hosts.slice(n, n + 20).map((h) => h.hostid), selectValueMap: "extend",
    }));
  }
  const now = Math.floor(Date.now() / 1000), byId = new Map(items.map((i) => [i.itemid, i]));
  const hostById = new Map(hosts.map((h) => [h.hostid, h]));
  // Saved IDs outside the inventory are checked explicitly; inaccessible is not the same as deleted.
  const ids = [...new Set(links.flatMap((l) => String(l.zabbix_item || "").split(",").map((id) => id.trim()).filter((id) => /^\d+$/.test(id))))];
  for (let n = 0; n < ids.length; n += 100) {
    const absent = ids.slice(n, n + 100).filter((id) => !byId.has(id));
    if (absent.length) for (const i of await rpc("item.get", { output: ["itemid", "hostid", "name", "key_", "lastclock", "status", "state"], itemids: absent, selectHosts: ["host"] })) byId.set(i.itemid, i);
  }
  console.log(`INVENTÁRIO DWDM | ${hosts.length} hosts acessíveis | ${items.length} itens | ${new Date(now * 1000).toISOString()}`);
  for (const h of hosts) {
    const selected = items.filter((i) => i.hostid === h.hostid && (stateKey.test(i.key_) || rxKey.test(i.key_)));
    console.log(`\nHOST ${h.host} | habilitado=${h.status === "0"} | estados/Rx=${selected.length}`);
    for (const i of selected) {
      const age = Number(i.lastclock) > 0 ? now - Number(i.lastclock) : null;
      const valid = h.status === "0" && i.status === "0" && i.state === "0" && age !== null && age >= 0 && age <= 300;
      const meanings = !Array.isArray(i.valuemap) ? (i.valuemap?.mappings || []).map((m) => `${m.value}=${m.newvalue}`).join(", ") : "";
      console.log(`${i.itemid} | ${i.name} | ${i.key_} | valor=${i.lastvalue} ${i.units || ""} | idade=${age === null ? "nunca coletou" : age + "s"} | leitura recente=${valid}${meanings ? " | significados=" + meanings : ""}`);
    }
  }
  console.log(`\nCADASTRO DO MAPA | ${links.length} ligações DWDM`);
  for (const l of links) {
    console.log(`\nLigação ${l.id}: ${l.a_name} ↔ ${l.b_name} | tipo=${l.monitor_kind} | host=${l.zabbix_host || "-"}`);
    const saved = String(l.zabbix_item || "").split(",").map((id) => id.trim()).filter(Boolean);
    if (!saved.length) console.log("SEM ITEM: não religa automaticamente.");
    for (let n = 0; n < saved.length; n++) {
      const id = saved[n], i = byId.get(id);
      if (!i) { console.log(`ITEM ${id}: ausente ou não acessível à conta; conferir antes de substituir.`); continue; }
      const host = hostById.get(i.hostid)?.host || i.hosts?.[0]?.host || "";
      const expected = l.monitor_kind === "dci_osc_pair" ? String(l.zabbix_host).split(",")[n]?.trim() : String(l.zabbix_host).trim();
      console.log(`ITEM ${id}: ${host} | ${i.name} | ${i.key_}${host !== expected ? " | ATENÇÃO: host diferente do cadastrado" : ""}`);
    }
  }
  console.log("\nOTN identifica canal: não usar para inventar cabo, responsável ou rompimento físico. Rx Reference não é o Rx atual.");
  console.log("Nenhuma alteração foi feita no mapa ou no Zabbix.");
} finally { if (token) await rpc("user.logout", {}).catch(() => {}); }