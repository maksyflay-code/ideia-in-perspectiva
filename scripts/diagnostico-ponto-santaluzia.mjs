// Somente leitura. Mostra o que o mapa tem cadastrado para Santa Luzia, Paulo Afonso e Patos:
// pontos, ligações e rompimentos gravados. Não altera nada.
// Uso na VM: docker compose exec -T mapa-dwdm node --input-type=module - < scripts/diagnostico-ponto-santaluzia.mjs
import { DatabaseSync } from "node:sqlite";

const path = process.env.DATABASE_PATH || "./data/mapa.db";
let db;
try {
  db = new DatabaseSync(path, { readOnly: true });
} catch {
  db = new DatabaseSync(path);
}

const pops = db
  .prepare(
    `SELECT id, name, city, lat, lng, notes FROM pops
     WHERE lower(replace(name, '-', '')) LIKE '%santaluzia%'
        OR lower(replace(name, '-', '')) LIKE '%slz%'
        OR lower(replace(name, '-', '')) LIKE '%pauloafonso%'
        OR lower(replace(name, '-', '')) LIKE '%paf%'
        OR lower(replace(name, '-', '')) LIKE '%patos%'
        OR lower(city) LIKE '%santa luzia%'
        OR lower(city) LIKE '%paulo afonso%'
        OR lower(city) LIKE '%patos%'
     ORDER BY id`,
  )
  .all();

console.log(`Pontos cadastrados que combinam: ${pops.length}`);
for (const p of pops) {
  console.log(`  pop ${p.id} | ${p.name} | ${p.city} | ${p.lat}, ${p.lng} | notas: ${p.notes || "-"}`);
}

if (!pops.length) {
  console.log("\nNenhum ponto de Santa Luzia / Paulo Afonso / Patos no cadastro do mapa.");
  console.log("Sem ponto cadastrado, o mapa não tem ligação para acompanhar e o responsável pelo reparo nunca aparece.");
} else {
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
      `  link ${l.id} | ${l.de} <-> ${l.para} | host=${l.zabbix_host || "-"} | item=${item || "SEM MONITORAMENTO"} | ${l.distance_km} km`,
    );
  }

  const linkIds = links.map((l) => l.id);
  if (linkIds.length) {
    const outages = db
      .prepare(
        `SELECT * FROM outages WHERE link_id IN (${linkIds.map(() => "?").join(",")}) ORDER BY id`,
      )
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
