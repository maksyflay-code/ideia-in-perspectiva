// Somente leitura. Não exporta credenciais SNMP, senhas, parâmetros de scripts nem interfaces.
// Na VM: docker exec -i mapa-dwdm node --input-type=module - < scripts/diagnostico-erros-opticos.mjs
const url = process.env.ZABBIX_URL;
const username = process.env.ZABBIX_USER;
const password = process.env.ZABBIX_PASSWORD;
if (!url || !username || !password) throw new Error("Zabbix não configurado no container.");
const endpoint = url.replace(/\/+$/, "") + "/api_jsonrpc.php";
let token;
async function rpc(method, params) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json-rpc", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", method, params, id: 1 }),
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) throw new Error(`${method}: HTTP ${response.status}`);
  const data = await response.json();
  if (data.error) throw new Error(`${method}: consulta recusada pelo Zabbix`);
  return data.result;
}
try {
  token = await rpc("user.login", { username, password });
  const hosts = await rpc("host.get", {
    output: ["hostid", "host", "name", "status"],
    filter: { host: ["Padtec - Servidor", "sw-capimgrosso", "sw-juazeiro", "sw-paf", "sw-picos", "sw-sousa", "sw-vilanova", "sw-santaluzia", "sw-cge", "sw-euclides1", "sw-mossoro", "sw-cdn-fsa", "sw-vtal"] },
    selectParentTemplates: ["name"], sortfield: "host",
  });
  const report = { coletado_em: new Date().toISOString(), hosts: [] };
  for (const host of hosts) {
    const items = await rpc("item.get", {
      hostids: [host.hostid],
      output: ["itemid", "name", "key_", "type", "snmp_oid", "master_itemid", "error", "lastvalue", "lastclock", "status", "state", "value_type", "units"],
      sortfield: "name",
    });
    report.hosts.push({ ...host, itens: items.filter((item) =>
      /laneRxPower|optMdlRxSignalLow|pinLine|poutLine|PinSFP|PoutSFP|INLine/i.test(item.key_)
    ) });
  }
  console.log(JSON.stringify(report, null, 2));
} finally {
  if (token) await rpc("user.logout", {}).catch(() => {});
}