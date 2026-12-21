// Somente leitura. Lista os alarmes usados para decidir o responsável pelo reparo em Santa Luzia × Paulo Afonso:
// DCI Datacom (OSC e Lines), TM800G #1302/#1312 e portas dos switches. Não imprime credenciais nem altera nada.
// Uso na VM: docker exec -i mapa-dwdm node --input-type=module - < scripts/diagnostico-santaluzia.mjs
const base = (process.env.ZABBIX_URL || "").replace(/\/+$/, "") + "/api_jsonrpc.php";
const username = process.env.ZABBIX_USER;
const password = process.env.ZABBIX_PASSWORD;
if (!base || !username || !password) throw new Error("Zabbix não configurado no container");
let token = null;
async function rpc(method, params) {
  const res = await fetch(base, {
    method: "POST",
    headers: { "Content-Type": "application/json-rpc", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", method, params, id: 1 }),
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`Zabbix HTTP ${res.status}`);
  const j = await res.json();
  if (j.error) throw new Error(`Consulta ${method} recusada: ${j.error.data || j.error.message}`);
  return j.result;
}
const HOSTS = ["dci-datacom-santaluzia", "dci-datacom-patos", "dci-datacom-paf", "sw-santaluzia", "sw-paf", "Padtec - Servidor"];
const WANTED = /osc|line|lag|paf|santa ?luzia|patos|slz|#1302|#1312|\[1302\]|\[1312\]/i;
token = await rpc("user.login", { username, password });
const hosts = await rpc("host.get", { output: ["hostid", "host"], filter: { host: HOSTS } });
console.log("Hosts encontrados:", hosts.map((h) => h.host).join(", ") || "nenhum");
console.log("Hosts dci-datacom existentes:", (await rpc("host.get", { output: ["host"], search: { host: "dci-datacom" } })).map((h) => h.host).join(", "));
for (const h of hosts) {
  const padtec = h.host === "Padtec - Servidor";
  const items = (await rpc("item.get", { output: ["itemid", "name", "key_", "lastvalue", "lastclock", "state", "value_type"], hostids: [h.hostid], sortfield: "name" }))
    .filter((i) => (padtec ? /#1302|#1312|\[1302\]|\[1312\]/.test(i.name + i.key_) : WANTED.test(i.name + i.key_)) && i.value_type !== "4" && String(i.lastvalue).length < 60);
  console.log(`\n=== ${h.host} · ${items.length} itens ===`);
  for (const i of items) console.log(`${i.itemid} | ${i.name} | ${i.key_} | valor=${i.lastvalue} | estado=${i.state}`);
  const triggers = (await rpc("trigger.get", { output: ["triggerid", "description", "value", "lastchange", "status"], hostids: [h.hostid], expandDescription: true, selectItems: ["itemid", "key_"] }))
    .filter((t) => (padtec ? /#1302|#1312/.test(t.description) : WANTED.test(t.description)));
  console.log(`--- alarmes configurados (valor 1 = ativo agora) ---`);
  for (const t of triggers) console.log(`${t.triggerid} | ${t.description} | valor=${t.value} | itens=${t.items.map((i) => `${i.itemid}:${i.key_}`).join(",")}`);
}
