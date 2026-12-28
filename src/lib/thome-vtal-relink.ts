import { DMOS_OSC_STATE_KEY, type InterfaceItem } from "./link-status";
import type { Link, Pop } from "./network.types";

export const THOME_VTAL_HOSTS = ["dci-datacom-thome", "dci-datacom-vtal1"] as const;
export type DciLiveItem = InterfaceItem & { name: string };
type RelinkLink = Pick<Link, "id" | "from_pop" | "to_pop" | "zabbix_host" | "zabbix_item" | "monitor_kind">;
type RelinkPop = Pick<Pop, "id" | "name">;
export type ThomeVtalRelinkRow = {
  linkId: number | null;
  state: "ready" | "current" | "blocked";
  reason: string;
  items: { host: string; itemid: string; name: string; key: string; value: string }[];
  seen: string[];
};

function oscFor(items: DciLiveItem[], host: string, destination: string) {
  const name = new RegExp(`OSC:\\s*osc-1/1/2\\s+-\\s+${destination}(?:\\s+-|\\s+est[aá]\\b|$)`, "i");
  return items.filter((item) => item.hosts.some((h) => h.host === host) && DMOS_OSC_STATE_KEY.test(item.key_)
    && /\[1,1,2\]$/.test(item.key_) && name.test(item.name));
}

const normalize = (value: string) =>
  value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** Site token of a technical host name, without its trailing port digit: "dci-datacom-vtal1" becomes "vtal". */
const siteToken = (host: string) => normalize(host.split("-").pop() ?? host).replace(/\d+$/, "");

/** POPs whose name looks like the technical host, so a blocked message can say what the map actually has. */
function popCandidates(pops: RelinkPop[], host: string) {
  const token = siteToken(host), key = normalize(host);
  return pops
    .filter((p) => normalize(p.name).includes(token) || normalize(p.name).includes(key))
    .slice(0, 6)
    .map((p) => `${p.name} (pop ${p.id})`);
}

/** Plans only the two OSC 1/1/2 endpoints confirmed by the owner's Zabbix screenshot. */
export function planThomeVtalRelink(pops: RelinkPop[], links: RelinkLink[], items: DciLiveItem[]): ThomeVtalRelinkRow {
  const [aName, bName] = THOME_VTAL_HOSTS;
  const a = pops.filter((p) => p.name === aName), b = pops.filter((p) => p.name === bName);
  const base = { linkId: null, items: [], seen: [] as string[] };
  if (a.length !== 1 || b.length !== 1 || !a[0] || !b[0]) {
    const missing = [aName, bName].filter((_, index) => (index === 0 ? a.length : b.length) !== 1);
    const hint = missing
      .map((host) => `${host}: ${popCandidates(pops, host).join("; ") || "nenhum ponto parecido"}`)
      .join(" | ");
    return { ...base, state: "blocked", reason: `Cadastre exatamente ${aName} e ${bName} no mapa. No mapa agora: ${hint}` };
  }
  const matches = links.filter((l) => (l.from_pop === a[0]!.id && l.to_pop === b[0]!.id) || (l.from_pop === b[0]!.id && l.to_pop === a[0]!.id));
  const link = matches[0];
  if (matches.length !== 1 || !link)
    return { ...base, state: "blocked", reason: matches.length ? "Há mais de uma ligação Thomé ↔ Vtal; escolha o cabo correto no Admin" : "A ligação Thomé ↔ Vtal não está cadastrada" };
  const linkId = link.id;
  if (!["interface", "dci_osc_pair"].includes(link.monitor_kind ?? "interface"))
    return { ...base, linkId, state: "blocked", reason: "A ligação usa outro tipo de monitoramento; ela foi preservada" };
  const candidates = [oscFor(items, aName, "VTAL"), oscFor(items, bName, "THOME")];
  const seen = items.filter((item) => item.hosts.some((h) => THOME_VTAL_HOSTS.includes(h.host as typeof THOME_VTAL_HOSTS[number])) && /osc/i.test(`${item.name} ${item.key_}`))
    .map((item) => `${item.hosts[0]?.host ?? "?"}: ${item.name} (${item.key_})`).slice(0, 20);
  if (candidates.some((found) => found.length !== 1))
    return { ...base, linkId, state: "blocked", reason: "Não encontrei exatamente um OSC 1/1/2 com destino confirmado em cada ponta", seen };
  const selected = [candidates[0]![0]!, candidates[1]![0]!];
  if (selected.some((item) => item.status !== "0" || item.state !== "0"))
    return { ...base, linkId, state: "blocked", reason: "Um dos itens OSC está desabilitado ou não suportado no Zabbix", seen };
  const hosts = [...THOME_VTAL_HOSTS];
  const ids = selected.map((item) => item.itemid);
  const details = selected.map((item, index) => ({ host: hosts[index]!, itemid: item.itemid, name: item.name, key: item.key_, value: item.lastvalue }));
  if (link.monitor_kind === "dci_osc_pair" && link.zabbix_host === hosts.join(",") && link.zabbix_item === ids.join(","))
    return { linkId, state: "current", reason: "Os dois OSC confirmados já estão cadastrados", items: details, seen };
  return { linkId, state: "ready", reason: "OSC 1/1/2 confirmado nas duas pontas; pronto para monitorar em conjunto", items: details, seen };
}
