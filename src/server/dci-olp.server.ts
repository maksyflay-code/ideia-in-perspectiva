import type { Db } from "./db.server";
import { queryZabbix } from "./zabbix.server";
import { dciOlpRow, type DciOlpItem, type DciOlpReview, type DciOlpSaved } from "@/lib/dci-olp";
import type { Link, Pop } from "@/lib/network.types";
import { olpSignalRxKey } from "@/lib/olp-status";

const output = ["itemid", "name", "key_", "lastvalue", "lastclock", "status", "state"];
async function itemsFor(params: Record<string, unknown>): Promise<DciOlpItem[]> {
  return await queryZabbix("item.get", { output, selectHosts: ["host"], selectValueMap: "extend", ...params }) as DciOlpItem[];
}
const popsOf = (d: Db) => d.prepare("SELECT id,name FROM pops").all() as Pick<Pop, "id" | "name">[];
const linksOf = (d: Db) => d.prepare("SELECT * FROM links ORDER BY id").all() as Link[];

/** Read-only inventory; names are evidence to review, not automatic destinations. */
export async function reviewDciOlp(d: Db): Promise<DciOlpReview> {
  const hosts = (await queryZabbix("host.get", { output: ["hostid", "host"] }) as { hostid: string; host: string }[]).filter((h) => /^dci-datacom-/i.test(h.host));
  const items: DciOlpItem[] = [];
  for (let offset = 0; offset < hosts.length; offset += 20) {
    items.push(...await itemsFor({ hostids: hosts.slice(offset, offset + 20).map((h) => h.hostid), search: { key_: ["dwdmDMOS.olp.line1", "dwdmDMOS.olp.line2"] }, searchByAny: true }));
  }
  const pops = popsOf(d), links = linksOf(d);
  const olpLinks = links.filter((l) => l.monitor_kind === "olp_power" || items.some((i) => i.itemid === l.zabbix_item && olpSignalRxKey(i.key_)));
  const ids = [...new Set(olpLinks.flatMap((l) => l.zabbix_item.split(",").map((id) => id.trim()).filter((id) => /^\d+$/.test(id))))];
  const found = new Set(items.map((i) => i.itemid));
  for (let offset = 0; offset < ids.length; offset += 100) {
    const absent = ids.slice(offset, offset + 100).filter((id) => !found.has(id));
    if (absent.length) for (const i of await itemsFor({ itemids: absent })) found.add(i.itemid);
  }
  const missing = olpLinks.flatMap((l) => {
    const missingIds = l.zabbix_item.split(",").map((id) => id.trim()).filter((id) => /^\d+$/.test(id) && !found.has(id));
    return missingIds.length ? [{ linkId: l.id, from: pops.find((p) => p.id === l.from_pop)?.name ?? "?", to: pops.find((p) => p.id === l.to_pop)?.name ?? "?", notes: l.notes ?? "", missingIds }] : [];
  });
  const rows = items.flatMap((item) => {
    const row = dciOlpRow(item, items);
    return row ? [{ ...row, sourceExists: pops.filter((p) => p.name === row.host).length === 1, registered: links.filter((l) => l.zabbix_host === row.host && l.zabbix_item === row.itemId).map((l) => l.id) }] : [];
  }).sort((a, b) => `${a.host} ${a.slot} ${a.line}`.localeCompare(`${b.host} ${b.slot} ${b.line}`));
  return { rows, missing };
}

type Choice = { host: string; itemId: string; toPop: number; linkId?: number; onlyEmptyPair?: boolean };
/** Explicit destination/cable choice, revalidated live before any transaction. Never changes historical outages. */
export async function saveDciOlp(d: Db, choice: Choice): Promise<DciOlpSaved> {
  const candidates = await itemsFor({ itemids: [choice.itemId] });
  const selected = candidates.filter((i) => i.itemid === choice.itemId && i.hosts.some((h) => h.host === choice.host));
  if (selected.length !== 1 || !selected[0]) throw new Error("Item não encontrado de forma única neste host; consulte novamente.");
  const item = selected[0];
  const key = olpSignalRxKey(item.key_);
  if (!key) throw new Error("Selecione Estado do sinal da Line OLP, nunca margem, potência ou OTN.");
  const rx = await itemsFor({ filter: { key_: key } });
  const row = dciOlpRow(item, rx);
  if (!row || row.status.state === "unknown") throw new Error("Estado da Line sem leitura válida nos últimos 5 minutos; nenhuma alteração aplicada.");
  d.exec("BEGIN IMMEDIATE");
  try {
    const pops = popsOf(d), sources = pops.filter((p) => p.name === choice.host);
    const source = sources[0], target = pops.find((p) => p.id === choice.toPop);
    if (sources.length !== 1 || !source) throw new Error(`Cadastre um único POP ${choice.host} no mapa; não será criada localização automática.`);
    if (!target || !target.name.startsWith("dci-datacom-") || target.id === source.id) throw new Error("Confirme um destino DCI diferente da origem.");
    const links = linksOf(d);
    const samePair = (l: Link) => (l.from_pop === source.id && l.to_pop === target.id) || (l.from_pop === target.id && l.to_pop === source.id);
    const already = links.filter((l) => l.zabbix_host === choice.host && l.zabbix_item === choice.itemId);
    if (already.length) {
      if (already.length !== 1 || !already[0] || !samePair(already[0]) || (already[0].monitor_kind ?? "interface") !== "interface" || (choice.linkId !== undefined && already[0].id !== choice.linkId)) throw new Error("Esse item já está associado a outro cabo ou tipo de monitoramento; revise o cadastro sem duplicar.");
      d.exec("COMMIT");
      return { linkId: already[0].id, created: false, message: "Esta Line já está cadastrada; nenhuma duplicação foi feita." };
    }
    const current = choice.linkId === undefined ? undefined : links.find((l) => l.id === choice.linkId);
    if (choice.onlyEmptyPair && links.some(samePair)) throw new Error("Há outro cabo entre Jacobina e Irecê. Escolha o cabo correto na revisão dos OLP.");
    if (choice.linkId !== undefined && (!current || !samePair(current))) throw new Error("O cabo escolhido não pertence a essas duas pontas.");
    if (current?.rx_items?.trim()) throw new Error("Esse cabo tem Rx físicos confirmados. Revise manualmente para não carregar leituras de outra porta.");
    const note = `Line ${row.line} · OLP ${row.slot}`;
    let linkId: number;
    if (current) {
      d.prepare("UPDATE links SET zabbix_host=?,zabbix_item=?,monitor_kind='interface',optical_down_value='',notes=CASE WHEN TRIM(COALESCE(notes,''))='' THEN ? ELSE notes END WHERE id=?")
        .run(choice.host, choice.itemId, note, current.id);
      linkId = current.id;
    } else {
      const result = d.prepare("INSERT INTO links(from_pop,to_pop,distance_km,zabbix_host,zabbix_item,monitor_kind,optical_down_value,notes) VALUES(?,?,0,?,?,'interface','',?)")
        .run(source.id, target.id, choice.host, choice.itemId, note);
      linkId = Number(result.lastInsertRowid);
    }
    d.exec("COMMIT");
    return { linkId, created: !current, message: current ? "Monitoramento da Line atualizado no cabo escolhido. Distância, observações e histórico preservados." : "Cabo da Line cadastrado. Os outros cabos foram preservados." };
  } catch (error) { d.exec("ROLLBACK"); throw error; }
}

export async function registerJacobinaIrece(d: Db): Promise<DciOlpSaved> {
  const from = "dci-datacom-jacobina", to = "dci-datacom-irece";
  const targets = popsOf(d).filter((p) => p.name === to);
  if (targets.length !== 1 || !targets[0]) throw new Error(`Cadastre um único POP ${to}; não será criada localização automática.`);
  const items = await itemsFor({ filter: { key_: "dwdmDMOS.olp.line1SignalStatus[1,5,1]" } });
  const matches = items.filter((i) => i.hosts.some((h) => h.host === from) && /^OLP:\s*olp-1\/5\/1\s*-\s*IRECE-CH31\s*-/i.test(i.name));
  if (matches.length !== 1 || !matches[0]) throw new Error("Não encontrei uma única Line 1 Jacobina → Irecê CH31 no Zabbix. Nenhuma alteração aplicada.");
  const source = popsOf(d).filter((p) => p.name === from);
  const pair = linksOf(d).filter((l) => source[0] && ((l.from_pop === source[0].id && l.to_pop === targets[0]!.id) || (l.to_pop === source[0].id && l.from_pop === targets[0]!.id)));
  if (pair.some((l) => l.zabbix_host !== from || l.zabbix_item !== matches[0]!.itemid)) throw new Error("Há outro cabo entre Jacobina e Irecê. Use a revisão dos OLP e escolha o cabo correto antes de salvar.");
  return saveDciOlp(d, { host: from, itemId: matches[0].itemid, toPop: targets[0].id, onlyEmptyPair: true });
}