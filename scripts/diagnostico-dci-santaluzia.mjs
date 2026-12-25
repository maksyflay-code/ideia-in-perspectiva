// Somente leitura. Procura no Zabbix os itens do DCI Datacom de Santa Luzia que a regra do reparo usa
// (OSC e potência de entrada da Line). Mostra também qualquer host parecido, para o caso de o nome ter mudado.
// Uso na VM: docker compose exec -T mapa-dwdm node --input-type=module - < scripts/diagnostico-dci-santaluzia.mjs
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

const now = Date.now() / 1000;
const OLD = ["176689", "176723"];

token = await rpc("user.login", { username, password });

const oldItems = await rpc("item.get", {
  output: ["itemid", "name", "key_", "status", "state", "lastvalue", "lastclock"],
  itemids: OLD,
  selectHosts: ["host"],
});
console.log("Itens que a regra usa hoje:");
for (const id of OLD) {
  const i = oldItems.find((x) => x.itemid === id);
  console.log(
    i
      ? `  ${id} | ${i.hosts[0]?.host ?? "-"} | ${i.name} | ${i.key_} | valor=${String(i.lastvalue).slice(0, 40)} | idade=${Math.round(now - Number(i.lastclock))}s | habilitado=${i.status === "0"} | suportado=${i.state === "0"}`
      : `  ${id} | NAO EXISTE MAIS NO ZABBIX`,
  );
}

const dciHosts = await rpc("host.get", { output: ["hostid", "host", "name"], search: { host: "dci-datacom" } });
console.log(`\nHosts dci-datacom no Zabbix: ${dciHosts.map((h) => h.host).join(", ") || "nenhum"}`);

const anySantaluzia = await rpc("host.get", {
  output: ["hostid", "host", "name"],
  search: { host: "santaluzia" },
  searchByAny: true,
});
const extra = anySantaluzia.filter((h) => !dciHosts.some((d) => d.hostid === h.hostid));
if (extra.length) console.log(`Outros hosts com "santaluzia" no nome: ${extra.map((h) => h.host).join(", ")}`);

const candidates = [...dciHosts, ...extra].filter((h) => /santaluzia|santa[-_]?luzia|slz/i.test(`${h.host} ${h.name ?? ""}`));
if (!candidates.length) {
  console.log("\nNenhum host de Santa Luzia encontrado. A regra do reparo não tem de onde ler o DCI.");
}

for (const h of candidates) {
  const items = await rpc("item.get", {
    output: ["itemid", "name", "key_", "lastvalue", "lastclock", "status", "state", "value_type"],
    hostids: [h.hostid],
    sortfield: "name",
  });
  console.log(`\n=== ${h.host} · ${items.length} itens no total ===`);
  const interesting = items.filter(
    (i) => i.value_type !== "4" && /osc|line|rx|tx|power|input|output|amp|patos|paf|loss/i.test(`${i.name} ${i.key_}`),
  );
  console.log(`Itens de óptica/supervisão: ${interesting.length}`);
  for (const i of interesting) {
    console.log(
      `${i.itemid} | ${i.name} | ${i.key_} | valor=${String(i.lastvalue).slice(0, 40)} | idade=${Math.round(now - Number(i.lastclock))}s | habilitado=${i.status === "0"} | suportado=${i.state === "0"}`,
    );
  }
  if (!interesting.length) {
    console.log("Nenhum item de óptica/supervisão nesse host. Primeiros 20 itens cadastrados:");
    for (const i of items.slice(0, 20)) console.log(`${i.itemid} | ${i.name} | ${i.key_}`);
  }
}

await rpc("user.logout", {}).catch(() => {});
