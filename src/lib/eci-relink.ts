import { ECI_OSC_SEGMENTS, IRECE_OSC_SEGMENT } from "./eci-monitoring";
import { OPER_STATUS_KEY } from "./link-status";

export type EciLiveItem = {
  itemid: string; name: string; key_: string; lastvalue: string;
  hosts: { host: string }[];
  valuemap?: { mappings?: { value: string; newvalue: string }[] } | unknown[];
};
type RelinkPop = { id: number; name: string };
type RelinkLink = { id: number; from_pop: number; to_pop: number; zabbix_host: string; zabbix_item: string; monitor_kind?: string };
export type EciRelinkRow = {
  label: string; linkId: number | null; host: string; port: string;
  /** ready = safe to switch; current = saved item still exists; blocked = needs a person. */
  state: "ready" | "current" | "blocked";
  reason: string;
  item?: { itemid: string; name: string; key: string; value: string };
  /** OSC item names found on the host, shown when nothing could be matched. */
  seen: string[];
};

const STANDARD_KEY = /net\.if\.status\[|ifOperStatus|mgmtOsc\.operStatus/i;
const STATUS_NAME = /estado operacional|oper(ation|ational)?[ _.-]?status/i;

/** Without a standard key, only the Zabbix value map can prove that 1 means up and 2 means down. */
function confirmsPolarity(item: EciLiveItem) {
  if (STANDARD_KEY.test(item.key_)) return true;
  const mappings = item.valuemap && !Array.isArray(item.valuemap) ? item.valuemap.mappings ?? [] : [];
  const text = (v: string) => mappings.find((m) => m.value === v)?.newvalue ?? "";
  return /\b(up|ativ[oa]|normal|ok)\b/i.test(text("1")) && /\b(down|inativ[oa]|ca[ií]d[oa]|falha)\b/i.test(text("2"));
}

/**
 * After a Zabbix template change the saved OSC item IDs stop existing. For each reviewed ECI span this
 * finds the single operational-status item of the same OSC port on the same host. Nothing is guessed:
 * zero or several matches, an unknown key or unproven polarity keep the span untouched.
 */
export function planEciRelink(pops: RelinkPop[], links: RelinkLink[], items: EciLiveItem[]): EciRelinkRow[] {
  return [...ECI_OSC_SEGMENTS, IRECE_OSC_SEGMENT].map((segment): EciRelinkRow => {
    const label = `${segment.host} ↔ ${segment.to}`;
    const hostItems = items.filter((i) => i.hosts.some((h) => h.host === segment.host));
    const osc = hostItems.filter((i) => /osc/i.test(`${i.name} ${i.key_}`));
    const base = { label, host: segment.host, port: segment.port, linkId: null, seen: [] as string[] };
    const blocked = (reason: string, extra: Partial<EciRelinkRow> = {}): EciRelinkRow => ({ ...base, state: "blocked", reason, ...extra });
    const from = pops.filter((p) => p.name === segment.host), to = pops.filter((p) => p.name === segment.to);
    const a = from[0], b = to[0];
    if (from.length !== 1 || to.length !== 1 || !a || !b) return blocked("Ponto não cadastrado ou duplicado no mapa");
    const matches = links.filter((l) => (l.from_pop === a.id && l.to_pop === b.id) || (l.from_pop === b.id && l.to_pop === a.id));
    const link = matches[0];
    if (matches.length !== 1 || !link) return blocked(matches.length ? "Mais de uma ligação entre estes pontos" : "Ligação não cadastrada no mapa");
    const linkId = link.id;
    if ((link.monitor_kind ?? "interface") !== "interface") return blocked("Ligação usa outro tipo de monitoramento; mantida como está", { linkId });
    const saved = items.find((i) => i.itemid === link.zabbix_item.trim());
    if (saved && saved.hosts.some((h) => h.host === link.zabbix_host.trim()) && OPER_STATUS_KEY.test(saved.key_))
      return { ...base, linkId, state: "current", reason: "O item salvo ainda existe no Zabbix", item: { itemid: saved.itemid, name: saved.name, key: saved.key_, value: saved.lastvalue } };
    const unit = /u(\d+)\/(\d+)$/.exec(segment.port);
    if (!unit) return blocked("Porta OSC sem unidade conhecida", { linkId });
    const inName = new RegExp(`(?:u|-)${unit[1]}/${unit[2]}(?!\\d)`), inKey = `[u${unit[1]},${unit[2]}]`;
    const candidates = osc.filter((i) => (inName.test(i.name) || i.key_.includes(inKey)) && (STATUS_NAME.test(i.name) || /oper/i.test(i.key_)));
    const seen = osc.map((i) => `${i.name} (${i.key_})`).slice(0, 12);
    const found = candidates[0];
    if (candidates.length !== 1 || !found)
      return blocked(candidates.length ? `Mais de um item de estado para a porta ${segment.port}` : `Nenhum item de estado da porta ${segment.port} neste equipamento`, { linkId, seen });
    const item = { itemid: found.itemid, name: found.name, key: found.key_, value: found.lastvalue };
    if (!OPER_STATUS_KEY.test(found.key_)) return blocked("Formato do item ainda não reconhecido pelo mapa", { linkId, item });
    if (!confirmsPolarity(found)) return blocked("O Zabbix não informa que 1 = ativa e 2 = caída neste item", { linkId, item });
    return { ...base, linkId, state: "ready", reason: "Item encontrado na mesma porta OSC", item };
  });
}
