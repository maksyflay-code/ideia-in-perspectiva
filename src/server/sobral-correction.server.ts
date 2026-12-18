import type { Db } from "./db.server";
import { listOpticalItems, queryZabbix } from "./zabbix.server";
import { interfaceStatus, type InterfaceItem } from "@/lib/link-status";
import { opticalStatus, PADTEC_MONITOR_HOST } from "@/lib/optical-status";
import type { Link, Pop } from "@/lib/network.types";

type Correction = {
  label: string;
  /** Exact technical name of the end that owns the monitored item. */
  a: string;
  /** Recognises the other end by its normalized name, since site spellings vary between installs. */
  b: (name: string) => boolean;
  oldItem: string;
  host: string;
  item: string;
  key: string;
  kind: "interface" | "padtec_loss";
  down: string;
};

const CORRECTIONS: Correction[] = [
  {
    label: "Juazeiro × Picos", a: "sw-juazeiro", b: (n) => n === "swpicos", oldItem: "169044",
    host: "sw-juazeiro", item: "188252", key: "net.if.status[ifOperStatus.83886084]", kind: "interface", down: "",
  },
  {
    label: "Canindé × Sobral", a: "padtec-sobral", b: (n) => n === "padteccaninde", oldItem: "157291",
    host: PADTEC_MONITOR_HOST, item: "141615", key: "cardPart2702_alarmLossLine1.[1317]", kind: "padtec_loss", down: "1",
  },
  {
    label: "Sobral × Fortaleza", a: "padtec-sobral", b: (n) => n.startsWith("padtec") && (n.includes("globenet") || n.includes("fortaleza")), oldItem: "157292",
    host: PADTEC_MONITOR_HOST, item: "141621", key: "cardPart2702_alarmLossLine2.[1317]", kind: "padtec_loss", down: "1",
  },
];

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** Finds the link by its owning end, the far end's name and the reviewed item, never by a guessed spelling. */
function findLink(pops: Pick<Pop, "id" | "name">[], links: Link[], c: Correction) {
  const owners = pops.filter((pop) => pop.name === c.a);
  const owner = owners[0];
  if (owners.length !== 1 || !owner) throw new Error(`${c.label}: cadastro do ponto ${c.a} ausente ou duplicado`);
  const names = new Map(pops.map((pop) => [pop.id, pop.name]));
  const other = (link: Link) => names.get(link.from_pop === owner.id ? link.to_pop : link.from_pop) ?? "";
  const touching = links.filter((link) => link.from_pop === owner.id || link.to_pop === owner.id);
  const matches = touching.filter((link) => c.b(norm(other(link))));
  const link = matches[0];
  if (matches.length !== 1 || !link) {
    const seen = touching.map((l) => `${other(l)} (item ${l.zabbix_item || "vazio"})`).join(", ") || "nenhuma";
    throw new Error(`${c.label}: ligação ${matches.length ? "duplicada" : "não encontrada"}. Ligações de ${c.a}: ${seen}`);
  }
  return link;
}

/** Applies only the three reviewed replacements, after validating every live item. */
export async function applySobralCorrections(d: Db) {
  const lagItems = await queryZabbix("item.get", {
    output: ["itemid", "key_", "lastvalue", "lastclock", "status", "state"],
    itemids: [CORRECTIONS[0]!.item], selectHosts: ["host"],
  }) as InterfaceItem[];
  const lag = lagItems.find((item) => item.itemid === CORRECTIONS[0]!.item && item.key_ === CORRECTIONS[0]!.key);
  const lagStatus = interfaceStatus(lag, "sw-juazeiro");
  if (lagStatus.state === "unknown") throw new Error(`Juazeiro × Picos: LAG-PICOS sem leitura válida (${lagStatus.message})`);

  const opticalItems = await listOpticalItems();
  for (const correction of CORRECTIONS.slice(1)) {
    const matches = opticalItems.filter((item) => item.itemid === correction.item && item.key_ === correction.key);
    const item = matches[0];
    if (matches.length !== 1 || !item) throw new Error(`${correction.label}: alarme ${correction.item} da nova placa não encontrado`);
    const probe: Link = {
      id: 0, from_pop: 0, to_pop: 0, distance_km: 0, zabbix_host: correction.host,
      zabbix_item: correction.item, monitor_kind: correction.kind, optical_down_value: correction.down,
    };
    const status = opticalStatus(item, probe);
    if (status.state === "unknown") throw new Error(`${correction.label}: ${status.message}`);
  }

  d.exec("BEGIN IMMEDIATE");
  try {
    const pops = d.prepare("SELECT id,name FROM pops").all() as Pick<Pop, "id" | "name">[];
    const links = d.prepare("SELECT * FROM links").all() as Link[];
    const update = d.prepare("UPDATE links SET zabbix_host=?,zabbix_item=?,monitor_kind=?,optical_down_value=? WHERE id=?");
    let updated = 0;
    let unchanged = 0;

    for (const correction of CORRECTIONS) {
      const link = findLink(pops, links, correction);
      if (link.zabbix_item !== correction.oldItem && link.zabbix_item !== correction.item)
        throw new Error(`${correction.label}: o item atual ${link.zabbix_item || "vazio"} não é o antigo ${correction.oldItem}; revise manualmente`);

      if (link.zabbix_host === correction.host && link.zabbix_item === correction.item &&
        (link.monitor_kind ?? "interface") === correction.kind && (link.optical_down_value ?? "") === correction.down) {
        unchanged++;
        continue;
      }
      update.run(correction.host, correction.item, correction.kind, correction.down, link.id);
      updated++;
    }
    d.exec("COMMIT");
    return { updated, unchanged };
  } catch (error) {
    d.exec("ROLLBACK");
    throw error;
  }
}
