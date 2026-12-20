// Leitura somente leitura dos painéis do Grafana (definição + séries dos gráficos).
// Não altera nada no Grafana, no Zabbix nem no mapa. A senha vem só por variável de ambiente
// digitada no terminal; nunca é gravada em arquivo nem impressa.
// Uso na VM: ver o bloco enviado no chat (docker exec -i ... node --input-type=module - < este arquivo).
const base = (process.env.GRAFANA_URL || "").replace(/\/+$/, "");
const user = process.env.GRAFANA_USER;
const pass = process.env.GRAFANA_PASSWORD;
if (!base || !user || !pass) throw new Error("Informe GRAFANA_URL, GRAFANA_USER e GRAFANA_PASSWORD");

const uids = (process.env.GRAFANA_DASHBOARDS || "spvl-padtec-novo,dewes95l5s4qod").split(",").map((s) => s.trim()).filter(Boolean);
const hours = Number(process.env.GRAFANA_HOURS || 168);
const maxPoints = Number(process.env.GRAFANA_POINTS || 300);
const auth = "Basic " + Buffer.from(`${user}:${pass}`).toString("base64");
const log = (...a) => console.error(...a);

async function api(path, body) {
  const res = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: { Accept: "application/json", Authorization: auth, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60000),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* resposta não é JSON */ }
  if (!res.ok) throw new Error(`HTTP ${res.status}${json?.message ? ` - ${json.message}` : ""}`);
  return json;
}

// Painéis dentro de linhas recolhidas ficam em row.panels.
const flatten = (panels = []) => panels.flatMap((p) => (p.type === "row" ? [p, ...flatten(p.panels)] : [p]));

function variables(dash) {
  const out = {};
  for (const v of dash.templating?.list || []) {
    const cur = v.current?.value;
    if (cur === undefined || cur === null) continue;
    out[v.name] = Array.isArray(cur) ? cur.join(",") : String(cur);
  }
  return out;
}

// Troca $var e ${var} pelo valor atual da variável do painel (melhor esforço).
function fill(value, vars) {
  const text = JSON.stringify(value).replace(/\$\{(\w+)(?::\w+)?\}|\$(\w+)/g, (m, a, b) => {
    const v = vars[a || b];
    return v === undefined ? m : JSON.stringify(v).slice(1, -1);
  });
  return JSON.parse(text);
}

const dsOf = (d) => (d && typeof d === "object" ? d : d ? { uid: String(d) } : null);

function summarize(frame) {
  const fields = frame.schema?.fields || [];
  const values = frame.data?.values || [];
  const ti = fields.findIndex((f) => f.type === "time");
  const series = [];
  fields.forEach((f, i) => {
    if (i === ti || f.type !== "number") return;
    const pts = [];
    (values[i] || []).forEach((v, k) => {
      if (v === null || v === undefined) return;
      pts.push([ti >= 0 ? values[ti][k] : k, v]);
    });
    const nums = pts.map((p) => p[1]);
    series.push({
      nome: f.config?.displayNameFromDS || f.config?.displayName || f.name,
      rotulos: f.labels || undefined,
      unidade: f.config?.unit || undefined,
      amostras: pts.length,
      minimo: nums.length ? Math.min(...nums) : null,
      maximo: nums.length ? Math.max(...nums) : null,
      ultimo: nums.length ? nums[nums.length - 1] : null,
      pontos: pts,
    });
  });
  return series;
}

const now = Date.now();
const out = { geradoEm: new Date(now).toISOString(), janelaHoras: hours, paineis: [] };

try {
  const me = await api("/api/user");
  log(`Acesso aceito para o usuário ${me.login}.`);
} catch (e) {
  log(`Falha no acesso ao Grafana: ${e.message}`);
  out.erroAcesso = e.message;
  console.log(JSON.stringify(out));
  process.exit(0);
}

for (const uid of uids) {
  const entry = { uid, graficos: [] };
  out.paineis.push(entry);
  let dash;
  try {
    dash = (await api(`/api/dashboards/uid/${uid}`)).dashboard;
  } catch (e) {
    entry.erro = e.message;
    log(`Painel ${uid}: ${e.message}`);
    continue;
  }
  entry.titulo = dash.title;
  const vars = variables(dash);
  entry.variaveis = (dash.templating?.list || []).map((v) => ({ nome: v.name, tipo: v.type, consulta: v.query, atual: vars[v.name] }));
  const panels = flatten(dash.panels).filter((p) => p.type !== "row");
  log(`Painel ${uid} (${dash.title}): ${panels.length} gráficos.`);

  for (const p of panels) {
    const g = { id: p.id, titulo: p.title, tipo: p.type, fonte: p.datasource, consultas: p.targets || [], series: [] };
    entry.graficos.push(g);
    if (!p.targets?.length) continue;
    const queries = fill(p.targets, vars)
      .filter((t) => !t.hide)
      .map((t) => ({ ...t, datasource: fill(dsOf(t.datasource) || dsOf(p.datasource), vars), intervalMs: Math.round((hours * 3600000) / maxPoints), maxDataPoints: maxPoints }))
      .filter((t) => t.datasource?.uid && !String(t.datasource.uid).startsWith("-- "));
    if (!queries.length) { g.erro = "sem fonte de dados consultável"; continue; }
    try {
      const r = await api("/api/ds/query", { from: String(now - hours * 3600000), to: String(now), queries });
      for (const [refId, res] of Object.entries(r.results || {})) {
        if (res.error) g.erro = `${refId}: ${res.error}`;
        for (const f of res.frames || []) g.series.push(...summarize(f).map((s) => ({ refId, ...s })));
      }
    } catch (e) {
      g.erro = e.message;
    }
  }
  const ok = entry.graficos.filter((g) => g.series.length).length;
  const bad = entry.graficos.filter((g) => g.erro).length;
  log(`Painel ${uid}: ${ok} gráficos com dados, ${bad} com erro.`);
}

console.log(JSON.stringify(out));
