import type { Db } from "./db.server";
import { listOpticalItems, queryZabbix } from "./zabbix.server";
import { interfaceStatus, type InterfaceItem } from "@/lib/link-status";
import { opticalStatus, PADTEC_MONITOR_HOST } from "@/lib/optical-status";
import type { Link, Pop } from "@/lib/network.types";

type Correction = {
  label: string;
  a: string[];
  b: string[];
  oldItem: string;
  host: string;
  item: string;
  key: string;
  kind: "interface" | "padtec_loss";
  down: string;
};

const CORRECTIONS: Correction[] = [
  {
    label: "Juazeiro × Picos", a: ["sw-juazeiro"], b: ["sw-picos"], oldItem: "169044",
    host: "sw-juazeiro", item: "188252", key: "net.if.status[ifOperStatus.83886084]", kind: "interface", down: "",
  },
  {
    label: "Canindé × Sobral", a: ["padtec-caninde"], b: ["padtec-sobral"], oldItem: "157291",
    host: PADTEC_MONITOR_HOST, item: "141615", key: "cardPart2702_alarmLossLine1.[1317]", kind: "padtec_loss", down: "1",
  },
  {
    label: "Sobral × Fortaleza", a: ["padtec-sobral"], b: ["padtec-globenet", "padtec-fortaleza-globenet", "padtec-fortaleza"], oldItem: "157292",
    host: PADTEC_MONITOR_HOST, item: "141621", key: "cardPart2702_alarmLossLine2.[1317]", kind: "padtec_loss", down: "1",
  },
];

function endpoint(pops: Pick<Pop, "id" | "name">[], aliases: string[], label: string) {
  const matches = pops.filter((pop) => aliases.includes(pop.name));
  const match = matches[0];
  if (matches.length !== 1 || !match) throw new Error(`${label}: cadastro do ponto ${aliases[0]} ausente ou duplicado`);
  return match.id;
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
      const from = endpoint(pops, correction.a, correction.label);
      const to = endpoint(pops, correction.b, correction.label);
      const matches = links.filter((link) =>
        (link.from_pop === from && link.to_pop === to) || (link.from_pop === to && link.to_pop === from));
      const link = matches[0];
      if (matches.length !== 1 || !link) throw new Error(`${correction.label}: ligação ausente ou duplicada`);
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
