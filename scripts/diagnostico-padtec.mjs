// Diagnóstico somente leitura do host "Padtec - Servidor" no Zabbix.
// Procura itens de potência óptica numérica (Rx/Tx/Pin) para saber se existe um valor em dBm
// por equipamento/porta/Line. Não altera nada.
// Uso na VM: docker exec -i mapa-dwdm node --input-type=module - < scripts/diagnostico-padtec.mjs
const base = (process.env.ZABBIX_URL || "").replace(/\/+$/, "") + "/api_jsonrpc.php";
const username = process.env.ZABBIX_USER;
const password = process.env.ZABBIX_PASSWORD;
if (!base || !username || !password) throw new Error("Zabbix não configurado no container");

const HOST = "Padtec - Servidor";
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

const fmt = (t) => (t ? new Date(Number(t) * 1000).toLocaleString("pt-BR", { timeZone: "America/Bahia" }) : "-");
// value_type: 0 = float, 3 = unsigned int -> ambos numéricos e utilizáveis como dBm.
const NUMERIC = new Set(["0", "3"]);

try {
  token = await rpc("user.login", { username, password });

  const hosts = await rpc("host.get", { output: ["hostid", "host"], filter: { host: [HOST] } });
  if (!hosts.length) {
    console.log(`Host "${HOST}" não encontrado no Zabbix.`);
    const parecidos = await rpc("host.get", { output: ["host"], search: { host: "padtec" }, searchByAny: true });
    console.log("Hosts com 'padtec' no nome:", parecidos.map((h) => h.host).join(", ") || "nenhum");
    process.exit(0);
  }
  const host = hosts[0];
  console.log(`Host "${HOST}" hostid=${host.hostid}`);

  const total = await rpc("item.get", { output: ["itemid"], hostids: [host.hostid], countOutput: true });
  console.log(`Total de itens no host: ${total}`);

  const items = await rpc("item.get", {
    output: ["itemid", "name", "key_", "lastvalue", "lastclock", "value_type", "status", "state", "units"],
    hostids: [host.hostid],
    search: { key_: ["laneRxPower", "RxPower", "rxpower", "optMdlRxSignal", "TxPower", "txpower", "rxPow", "pinLine", "PinLine"] },
    searchByAny: true,
    sortfield: "name",
    sortorder: "ASC",
    limit: 500,
  });

  const numeric = items.filter((i) => NUMERIC.has(String(i.value_type)));
  console.log(`\nItens com chave de potência óptica: ${items.length} (numéricos: ${numeric.length})`);

  if (!numeric.length) {
    console.log("NENHUM item numérico de potência óptica neste host.");
    if (items.length) {
      console.log("Itens de potência encontrados, mas não numéricos:");
      for (const i of items.slice(0, 40)) {
        console.log(`  ${i.itemid} | ${i.name} | ${i.key_} | tipo=${i.value_type} | valor=${i.lastvalue}`);
      }
    }
  } else {
    console.log("\nItens numéricos de potência óptica (até 120):");
    for (const i of numeric.slice(0, 120)) {
      const ativo = i.status === "0" ? "ativo" : "inativo";
      const suportado = i.state === "0" ? "suportado" : "não suportado";
      console.log(`  ${i.itemid} | ${i.name} | ${i.key_} | valor=${i.lastvalue}${i.units ? " " + i.units : ""} | ${fmt(i.lastclock)} | ${ativo}/${suportado}`);
    }
    if (numeric.length > 120) console.log(`  ... e mais ${numeric.length - 120} itens.`);
  }

  // Amostra dos nomes de alarme de Line, para casar equipamento/porta/Line com o mapa.
  const lines = await rpc("item.get", {
    output: ["itemid", "name", "key_", "lastvalue", "value_type"],
    hostids: [host.hostid],
    search: { name: ["Line"] },
    searchByAny: true,
    sortfield: "name",
    sortorder: "ASC",
    limit: 120,
  });
  console.log(`\nItens com "Line" no nome: ${lines.length} (amostra até 60)`);
  for (const i of lines.slice(0, 60)) {
    console.log(`  ${i.itemid} | ${i.name} | ${i.key_} | valor=${i.lastvalue} | tipo=${i.value_type}`);
  }
} finally {
  if (token) await rpc("user.logout", {}).catch(() => {});
}
