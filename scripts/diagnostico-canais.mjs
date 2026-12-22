// Diagnóstico somente leitura: onde cada canal DWDM aparece no Zabbix. Não altera nada e não imprime senhas.
// Uso na VM: docker compose exec -T mapa-dwdm node --input-type=module - < scripts/diagnostico-canais.mjs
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
const equip = /padtec|eci|datacom|dci|parks|dwdm/i;
const hosts = (await rpc("host.get", { output: ["hostid", "host", "name", "status"] })).filter((h) => equip.test(`${h.host} ${h.name}`));
// Qualquer texto que identifique um canal óptico: CH31, Canal, lambda, frequência, OCH/OTU/ODU.
const canal = /\bCH\s?-?\d{1,3}\b|canal|channel|lambda|wavelength|comprimento de onda|frequ[eê]nc|\boch\b|\botu\d*|\bodu\d*|\bC\d{2}\b/i;
const numero = (t) => (t.match(/\bCH\s?-?(\d{1,3})\b/i) || t.match(/\bC(\d{2})\b/) || [])[1];
const porCanal = new Map();
console.log(`Equipamentos DWDM no Zabbix: ${hosts.length}`);
for (const h of hosts) {
  const itens = await rpc("item.get", { output: ["itemid", "name", "key_", "lastvalue", "units", "status", "state"], hostids: [h.hostid] });
  const achados = itens.filter((i) => canal.test(`${i.name} ${i.key_}`));
  console.log(`\n### ${h.host} | nome visível=${h.name} | itens=${itens.length} | itens de canal=${achados.length}`);
  // Um nome por placa/porta basta: tira o tipo de medida para não repetir a mesma linha dezenas de vezes.
  const vistos = new Set();
  for (const i of achados) {
    const n = numero(i.name);
    if (n) { const k = `CH${Number(n)}`; if (!porCanal.has(k)) porCanal.set(k, new Set()); porCanal.get(k).add(`${h.host} | ${i.name}`); }
    const curto = i.name.replace(/\s*[-:]\s*[^-:]*$/, "");
    if (vistos.has(curto)) continue;
    vistos.add(curto);
    console.log(`  ${i.itemid} | ${i.name} | ${i.key_} | valor=${String(i.lastvalue).slice(0, 60)}${i.units ? " " + i.units : ""} | suportado=${i.state === "0"}`);
  }
}
console.log("\n##### RESUMO POR NÚMERO DE CANAL (onde cada canal aparece)");
for (const k of [...porCanal.keys()].sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)))) {
  console.log(`\n== ${k}: ${porCanal.get(k).size} ocorrência(s)`);
  for (const l of [...porCanal.get(k)].sort().slice(0, 60)) console.log(`  ${l}`);
}
