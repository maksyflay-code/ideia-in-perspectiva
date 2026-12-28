// Somente leitura. Mostra o que o mapa tem cadastrado para Thomé e Vtal:
// pontos com nome parecido, as ligações entre eles e os rompimentos gravados. Não altera nada.
// Uso na VM: docker compose exec -T mapa-dwdm node --input-type=module - < scripts/diagnostico-thome-vtal.mjs
import { DatabaseSync } from "node:sqlite";

const path = process.env.DATABASE_PATH || "./data/mapa.db";
let db;
try {
  db = new DatabaseSync(path, { readOnly: true });
} catch {
  db = new DatabaseSync(path);
}

// Comparação sem acentos, sem maiúsculas e sem hífens, para não depender da grafia exata.
const norm = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const TOKENS = ["thome", "vtal", "tal"];
const pops = db
  .prepare("SELECT id, name, city, lat, lng, notes FROM pops ORDER BY id")
  .all()
  .filter((p) => {
    const hay = `${norm(p.name)} ${norm(p.city)} ${norm(p.notes)}`;
    return TOKENS.some((t) => hay.includes(t));
  });

console.log(`Pontos cadastrados com nome parecido com Thomé ou Vtal: ${pops.length}`);
for (const p of pops) {
  console.log(`  pop ${p.id} | ${p.name} | ${p.city} | ${p.lat}, ${p.lng} | notas: ${p.notes || "-"}`);
}

const dci = db
  .prepare("SELECT id, name, city FROM pops WHERE lower(name) LIKE 'dci-datacom%' ORDER BY id")
  .all();
console.log(`\nPontos Datacom cadastrados no mapa: ${dci.length}`);
for (const p of dci) console.log(`  pop ${p.id} | ${p.name} | ${p.city}`);

if (pops.length) {
  const ids = pops.map((p) => p.id);
  const marks = ids.map(() => "?").join(",");
  const links = db
    .prepare(
      `SELECT l.*, pf.name AS de, pt.name AS para
       FROM links l
       JOIN pops pf ON pf.id = l.from_pop
       JOIN pops pt ON pt.id = l.to_pop
       WHERE l.from_pop IN (${marks}) OR l.to_pop IN (${marks})
       ORDER BY l.id`,
    )
    .all(...ids, ...ids);

  console.log(`\nLigações ligadas a esses pontos: ${links.length}`);
  for (const l of links) {
    const item = String(l.zabbix_item ?? "").trim();
    console.log(
      `  link ${l.id} | ${l.de} <-> ${l.para} | host=${l.zabbix_host || "-"} | item=${item || "SEM MONITORAMENTO"} | tipo=${l.monitor_kind || "interface"} | ${l.distance_km} km | notas: ${l.notes || "-"}`,
    );
  }

  const linkIds = links.map((l) => l.id);
  if (linkIds.length) {
    const outages = db
      .prepare(`SELECT * FROM outages WHERE link_id IN (${linkIds.map(() => "?").join(",")}) ORDER BY id`)
      .all(...linkIds);
    console.log(`\nRompimentos gravados para essas ligações: ${outages.length}`);
    for (const o of outages) {
      const desde = new Date(Number(o.started_at) * 1000).toLocaleString("pt-BR", { timeZone: "America/Bahia" });
      const ate = o.recovered_at
        ? new Date(Number(o.recovered_at) * 1000).toLocaleString("pt-BR", { timeZone: "America/Bahia" })
        : "em aberto";
      console.log(`  rompimento ${o.id} | link ${o.link_id} | desde ${desde} | ${ate} | ${o.message || "-"}`);
    }
  }
}

db.close();
