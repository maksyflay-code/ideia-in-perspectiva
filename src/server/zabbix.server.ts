// Read-only Zabbix client. Credentials come from ZABBIX_URL / ZABBIX_USER / ZABBIX_PASSWORD.
import type { Link, Pop } from "@/lib/network.types";
import { vivoRepair } from "@/lib/vivo-repair";
import { vilaNovaRepairs } from "@/lib/vilanova-repair";
import { interfaceStatus, interfaceGroupIds, interfaceGroupStatus, spvlStatus, type InterfaceItem, type LinkStatus } from "@/lib/link-status";
import { opticalStatus, opticalLossKey } from "@/lib/optical-status";
import { dciOscPairHosts, dciOscPairIds, dciOscPairStatus, dmosRxKey } from "@/lib/dci-osc";
import { olpItemIds, olpStatus, olpSignalRxKey, olpInputSignalKey } from "@/lib/olp-status";
import { pingLost, type PingItem } from "@/lib/ping-status";
import type { DiscoveryItem, DwdmKind } from "@/lib/dwdm-discovery";
export type PopStatus = {
  state: "ok" | "warn" | "down" | "unknown";
  problems: { name: string; severity: number }[];
  pingDown?: boolean;
};
export type ZabbixStatus = { enabled: boolean; error?: string; byName: Record<string, PopStatus>; byLink?: Record<string, LinkStatus>; /** Responsible party that depends on which alarms are active, by link id. */ repairByLink?: Record<string, string> };

let token: string | null = null;
let cache: { at: number; key: string; value: ZabbixStatus } | null = null;

function cfg() {
  const url = (process.env["ZABBIX_URL"] || "").replace(/\/+$/, "");
  const user = process.env["ZABBIX_USER"] || "";
  const password = process.env["ZABBIX_PASSWORD"] || "";
  return url && user && password ? { url: `${url}/api_jsonrpc.php`, user, password } : null;
}

async function rpc(url: string, method: string, params: unknown, auth?: string) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json-rpc", ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", method, params, id: 1 }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Zabbix HTTP ${res.status}`);
  const j = (await res.json()) as { result?: unknown; error?: { data?: string; message?: string } };
  if (j.error) throw new Error(j.error.data || j.error.message || "Erro Zabbix");
  return j.result;
}

async function call(c: NonNullable<ReturnType<typeof cfg>>, method: string, params: unknown) {
  if (!token) token = (await rpc(c.url, "user.login", { username: c.user, password: c.password })) as string;
  try {
    return await rpc(c.url, method, params, token);
  } catch (e) {
    if (/session|re-login|not authori[sz]ed/i.test(String(e))) {
      token = (await rpc(c.url, "user.login", { username: c.user, password: c.password })) as string;
      return rpc(c.url, method, params, token);
    }
    throw e;
  }
}

// Shared read-only connection for optional metrics; operational status stays independent.
export async function queryZabbix(method: "host.get" | "item.get" | "history.get" | "trigger.get" | "event.get", params: unknown) {
  const c = cfg();
  if (!c) throw new Error("Zabbix não configurado na VM");
  return call(c, method, params);
}

export async function getStatus(names: string[], links: Link[] = [], pops: Pick<Pop, "id" | "name">[] = []): Promise<ZabbixStatus> {
  const c = cfg();
  if (!c) return { enabled: false, byName: {} };
  const key = JSON.stringify([[...names].sort(), links.map((l) => [l.id, l.from_pop, l.to_pop, l.zabbix_host, l.zabbix_item, l.monitor_kind, l.optical_down_value]), pops.map((p) => [p.id, p.name])]);
  if (cache && cache.key === key && Date.now() - cache.at < 30000) return cache.value;
  try {
    const hosts = (await call(c, "host.get", {
      output: ["hostid", "host"],
      filter: { host: names },
    })) as { hostid: string; host: string }[];
    const byName: Record<string, PopStatus> = {};
    for (const n of names) byName[n] = { state: "unknown", problems: [] };
    const hostName = new Map(hosts.map((h) => [h.hostid, h.host]));
    for (const h of hosts) byName[h.host] = { state: "ok", problems: [] };
    if (hosts.length) {
      const triggers = (await call(c, "trigger.get", {
        output: ["description", "priority"],
        hostids: hosts.map((h) => h.hostid),
        filter: { value: 1 },
        monitored: true,
        skipDependent: true,
        expandDescription: true,
        selectHosts: ["hostid"],
      })) as { description: string; priority: string; hosts: { hostid: string }[] }[];
      for (const t of triggers) {
        const sev = Number(t.priority);
        for (const h of t.hosts) {
          const n = hostName.get(h.hostid);
          if (!n || !byName[n]) continue;
          const s = byName[n];
          s.problems.push({ name: t.description, severity: sev });
          if (sev >= 4) s.state = "down";
          else if (sev >= 2 && s.state !== "down") s.state = "warn";
        }
      }
      for (const s of Object.values(byName)) s.problems.sort((a, b) => b.severity - a.severity);
      try {
        const pings = (await call(c, "item.get", {
          output: ["key_", "lastvalue", "lastclock", "status", "state", "hostid"],
          hostids: hosts.map((h) => h.hostid),
          filter: { key_: "icmpping" },
        })) as (PingItem & { hostid: string })[];
        for (const i of pings) {
          const n = hostName.get(i.hostid);
          if (n && byName[n] && pingLost(i)) byName[n].pingDown = true;
        }
      } catch { /* ping is optional; never hide trigger status */ }
    }
    if (names.some((n) => n.startsWith(PADTEC_PREFIX))) {
      const padtec = await padtecTriggers(c, true);
      for (const n of names) if (n.startsWith(PADTEC_PREFIX)) byName[n] = { state: padtec.found ? "ok" : "unknown", problems: [] };
      for (const t of padtec.triggers) {
        const s = byName[t.pop];
        if (!s) continue;
        s.problems.push({ name: t.description, severity: t.severity });
        if (t.severity >= 4) s.state = "down";
        else if (t.severity >= 2 && s.state !== "down") s.state = "warn";
      }
      for (const n of names) byName[n]?.problems.sort((a, b) => b.severity - a.severity);
    }
    const byLink: Record<string, LinkStatus> = {};
    const repairByLink: Record<string, string> = {};
    const monitored = links.filter((l) => l.zabbix_item.trim());
    if (monitored.length) {
      try {
        const items = (await call(c, "item.get", {
          output: ["itemid", "name", "key_", "lastvalue", "lastclock", "status", "state"],
          itemids: [...new Set(monitored.flatMap((l) => l.monitor_kind === "olp_power" ? olpItemIds(l.zabbix_item) ?? [] : l.monitor_kind === "interface_group" ? interfaceGroupIds(l.zabbix_item) ?? [] : l.monitor_kind === "dci_osc_pair" ? dciOscPairIds(l.zabbix_item) ?? [] : l.monitor_kind === "padtec_spvl" ? l.zabbix_item.split(",").map((x) => x.trim()).filter(Boolean) : [l.zabbix_item.trim()]))],
          selectHosts: ["host"], selectValueMap: "extend",
        })) as (InterfaceItem & { name?: string })[];
        const byId = new Map(items.map((i) => [i.itemid, i]));
        const olpStateKeys = [...new Set(items.map((i) => olpInputSignalKey(i.key_)).filter(Boolean))];
        let olpStates: InterfaceItem[] = [];
        if (olpStateKeys.length) {
          try {
            olpStates = await call(c, "item.get", { output: ["itemid", "key_", "lastvalue", "lastclock", "status", "state"], filter: { key_: olpStateKeys }, selectHosts: ["host"], selectValueMap: "extend" }) as InterfaceItem[];
          } catch { /* New OLP without signal state stays unknown; never infer failure from margin. */ }
        }
        for (const l of monitored) {
          const repair = vivoRepair(l, pops, items);
          if (repair) repairByLink[String(l.id)] = repair;
          if (l.monitor_kind === "dci_osc_pair") {
            const ids = dciOscPairIds(l.zabbix_item), hosts = dciOscPairHosts(l.zabbix_host);
            byLink[String(l.id)] = ids && hosts
              ? dciOscPairStatus(ids.map((id) => byId.get(id)), hosts)
              : { state: "unknown", message: "Cadastre dois hosts e dois itens OSC válidos, um por ponta" };
            continue;
          }
          if (l.monitor_kind === "olp_power") {
            const ids = olpItemIds(l.zabbix_item);
            const inputs = ids?.filter((_, index) => index % 2 === 0).map((id) => byId.get(id));
            if (inputs?.some((i) => i && olpInputSignalKey(i.key_))) {
              const states = inputs.map((i) => {
                const key = i?.hosts.some((h) => h.host === l.zabbix_host.trim()) ? olpInputSignalKey(i.key_) : "";
                const matches = olpStates.filter((s) => key && s.key_ === key && s.hosts.some((h) => h.host === l.zabbix_host.trim()));
                return interfaceStatus(matches.length === 1 ? matches[0] : undefined, l.zabbix_host.trim());
              });
              byLink[String(l.id)] = states.find((s) => s.state === "down") ?? states.find((s) => s.state !== "up") ?? { state: "up", message: "Lines OLP cadastradas com sinal" };
            } else {
              byLink[String(l.id)] = ids ? olpStatus(ids.map((id) => byId.get(id)), l.zabbix_host.trim()) : { state: "unknown", message: "Itens da proteção óptica inválidos" };
            }
            continue;
          }
          if (l.monitor_kind === "interface_group") {
            const ids = interfaceGroupIds(l.zabbix_item);
            byLink[String(l.id)] = ids ? interfaceGroupStatus(ids.map((id) => byId.get(id)), l.zabbix_host.trim()) : { state: "unknown", message: "Lista de portas inválida" };
            continue;
          }
          if (l.monitor_kind === "padtec_spvl") {
            const ids = l.zabbix_item.split(",").map((x) => x.trim()).filter(Boolean);
            byLink[String(l.id)] = spvlStatus(ids.map((id) => byId.get(id)));
            continue;
          }
          if (l.monitor_kind !== "padtec_loss") {
            byLink[String(l.id)] = interfaceStatus(byId.get(l.zabbix_item.trim()), l.zabbix_host.trim());
            continue;
          }
          byLink[String(l.id)] = opticalStatus(byId.get(l.zabbix_item.trim()), l);
        }
      } catch {
        for (const l of monitored) byLink[String(l.id)] = { state: "unknown", message: "Não foi possível consultar a porta no Zabbix" };
      }
    }
    Object.assign(repairByLink, vilaNovaRepairs(links, pops, byName, byLink));
    const value = { enabled: true, byName, byLink, repairByLink };
    cache = { at: Date.now(), key, value };
    return value;
  } catch (e) {
    token = null;
    return { enabled: true, error: e instanceof Error ? e.message : String(e), byName: {} };
  }
}

export async function listHosts(prefix: string) {
  const c = cfg();
  if (!c) throw new Error("Zabbix não configurado (ZABBIX_URL/ZABBIX_USER/ZABBIX_PASSWORD)");
  const hosts = (await call(c, "host.get", {
    output: ["host"],
    selectInventory: ["location_lat", "location_lon"],
    ...(prefix ? { search: { host: prefix }, startSearch: true } : {}),
  })) as { host: string; inventory: { location_lat?: string; location_lon?: string } | [] }[];
  return hosts.map((h) => {
    const inv = Array.isArray(h.inventory) ? {} : h.inventory;
    const lat = Number(inv.location_lat);
    const lng = Number(inv.location_lon);
    return { host: h.host, lat: inv.location_lat && !isNaN(lat) ? lat : null, lng: inv.location_lon && !isNaN(lng) ? lng : null };
  });
}

// Padtec nodes are not separate Zabbix hosts: all alarms live on one host and are
// written as "POP: <NOME> - ...". Each site maps to a POP named padtec-<slug>.
export const PADTEC_HOST = "Padtec - Servidor";
export const PADTEC_PREFIX = "padtec-";

export function padtecSlug(site: string) {
  return (
    PADTEC_PREFIX +
    site
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
  );
}

export function padtecSite(description: string) {
  const m = /^POP:\s*(.+?)\s+-\s/.exec(description);
  return m ? m[1]!.trim() : null;
}

async function padtecTriggers(c: NonNullable<ReturnType<typeof cfg>>, onlyActive: boolean) {
  const hosts = (await call(c, "host.get", { output: ["hostid"], filter: { host: [PADTEC_HOST] } })) as { hostid: string }[];
  if (!hosts.length) return { found: false, triggers: [] as { pop: string; site: string; description: string; severity: number }[] };
  const list = (await call(c, "trigger.get", {
    output: ["description", "priority"],
    hostids: [hosts[0]!.hostid],
    ...(onlyActive ? { filter: { value: 1 }, monitored: true, skipDependent: true } : {}),
    expandDescription: true,
  })) as { description: string; priority: string }[];
  const triggers = [];
  for (const t of list) {
    const site = padtecSite(t.description);
    if (site) triggers.push({ pop: padtecSlug(site), site, description: t.description, severity: Number(t.priority) });
  }
  return { found: true, triggers };
}

export async function listPadtecSites() {
  const c = cfg();
  if (!c) throw new Error("Zabbix não configurado (ZABBIX_URL/ZABBIX_USER/ZABBIX_PASSWORD)");
  const r = await padtecTriggers(c, false);
  if (!r.found) throw new Error(`Host "${PADTEC_HOST}" não encontrado no Zabbix`);
  const sites = new Map<string, string>();
  for (const t of r.triggers) sites.set(t.pop, t.site);
  return [...sites].map(([host, site]) => ({ host, site }));
}

export type OpticalItem = InterfaceItem & { name: string; valuemap: { mappings?: { value: string; newvalue: string }[] } };
export async function listOpticalItems(): Promise<OpticalItem[]> {
  const c = cfg();
  if (!c) throw new Error("Zabbix não configurado na VM");
  const hosts = (await call(c, "host.get", { output: ["hostid"], filter: { host: [PADTEC_HOST] } })) as { hostid: string }[];
  const host = hosts[0];
  if (!host) throw new Error("Host Padtec - Servidor não encontrado");
  const items = (await call(c, "item.get", {
    output: ["itemid", "name", "key_", "lastvalue", "lastclock", "status", "state"],
    hostids: [host.hostid], selectHosts: ["host"], selectValueMap: "extend",
    search: { key_: "alarmLossLine" },
  })) as OpticalItem[];
  return items.filter((i) => opticalLossKey.test(i.key_)).sort((a, b) => a.name.localeCompare(b.name));
}

export async function listDwdmItems(kind: DwdmKind): Promise<DiscoveryItem[]> {
  const c = cfg();
  if (!c) throw new Error("Zabbix não configurado na VM");
  const hosts = await call(c, "host.get", {
    output: ["hostid", "host"],
    ...(kind === "padtec" ? { filter: { host: [PADTEC_HOST] } } : { search: { host: "eci-" }, startSearch: true }),
  }) as { hostid: string; host: string }[];
  const selected = hosts.filter((h) => kind === "padtec" ? h.host === PADTEC_HOST : h.host.startsWith("eci-"));
  if (!selected.length) throw new Error("Nenhum equipamento deste tipo encontrado no Zabbix");
  return await call(c, "item.get", {
    output: ["itemid", "name", "key_"], hostids: selected.map((h) => h.hostid), selectHosts: ["host"],
  }) as DiscoveryItem[];
}


/**
 * Switch-port Rx vs each module's own low threshold, including every physical member of a port group.
 * With `pops`, repair samples also carry the Rx of the port on the other end of the same link; status stays local-only.
 */
export async function getAttenuation(links: Link[], pops: { id: number; name: string }[] = []) {
  const { matchFarPort, switchSite } = await import("@/lib/far-port");
  const { attenuationStatus, combineStatus, interfacePrefix } = await import("@/lib/attenuation");
  const c = cfg();
  const byLink: Record<string, LinkStatus> = {};
  const low: import("@/lib/attenuation").LowPort[] = [];
  const samples: Record<string, import("@/lib/outages").RepairOpticalSample[]> = {};
  const portIds = (l: Link) => [...new Set(l.monitor_kind === "interface_group"
    ? interfaceGroupIds(l.zabbix_item) ?? []
    : [l.zabbix_item.trim()])].filter((id) => /^\d+$/.test(id));
  const rxIds = (l: Link) => (l.rx_items ?? "").split(",").map((s) => s.trim()).filter((id) => /^\d+$/.test(id));
  const ids = [...new Set(links.flatMap(portIds))];
  if (!c || !ids.length) return { byLink, low, samples };
  const ports = (await call(c, "item.get", { output: ["itemid", "hostid", "name"], itemids: ids, selectHosts: ["host"] })) as { itemid: string; hostid: string; name: string; hosts?: { host: string }[] }[];
  const hostids = [...new Set(ports.map((p) => p.hostid))];
  if (!hostids.length) return { byLink, low, samples };
  const popName = new Map(pops.map((p) => [p.id, p.name]));
  const isSwitch = (name: string | undefined): name is string => !!name && name.startsWith("sw-");
  const ends = (l: Link) => [popName.get(l.from_pop), popName.get(l.to_pop)].filter(isSwitch);
  const sites = pops.filter((p) => isSwitch(p.name)).map((p) => switchSite(p.name));
  const farNames = [...new Set(links.flatMap((l) => (ends(l).length === 2 ? ends(l) : [])))];
  const hostIdByName = new Map<string, string>();
  if (farNames.length) {
    try {
      const found = (await call(c, "host.get", { output: ["hostid", "host"], filter: { host: farNames } })) as { hostid: string; host: string }[];
      for (const h of found) hostIdByName.set(h.host, h.hostid);
    } catch {
      // The far end is an extra reading; without it the local port still reports as before.
    }
  }
  const optical = (await call(c, "item.get", {
    output: ["itemid", "hostid", "name", "key_", "lastvalue", "lastclock", "value_type"],
    hostids: [...new Set([...hostids, ...hostIdByName.values()])],
    search: { key_: ["laneRxPower", "optMdlRxSignalLow"] }, searchByAny: true, filter: { status: 0 },
  })) as { itemid: string; hostid: string; name: string; key_: string; lastvalue: string; lastclock: string; value_type: string }[];
  const readings = new Map<string, { rx?: string; threshold?: string; clock?: string; rxItemId?: string; historyType?: number }>();
  for (const o of optical) {
    const k = o.hostid + "|" + interfacePrefix(o.name);
    const r = readings.get(k) ?? {};
    if (o.key_.startsWith("laneRxPower")) {
      r.rx = o.lastvalue;
      r.clock = o.lastclock;
      r.rxItemId = o.itemid;
      r.historyType = Number(o.value_type);
    } else r.threshold = o.lastvalue;
    readings.set(k, r);
  }
  const byId = new Map(ports.map((p) => [p.itemid, p]));
  const rxKey = new Map(optical.filter((o) => o.key_.startsWith("laneRxPower")).map((o) => [o.itemid, { hostid: o.hostid, name: o.name }]));
  const rxByHost = new Map<string, { itemid: string; name: string }[]>();
  for (const o of optical) if (o.key_.startsWith("laneRxPower")) rxByHost.set(o.hostid, [...(rxByHost.get(o.hostid) ?? []), { itemid: o.itemid, name: o.name }]);
  for (const l of links) {
    const linkSamples: import("@/lib/outages").RepairOpticalSample[] = [];
    const farSamples: import("@/lib/outages").RepairOpticalSample[] = [];
    let combined: LinkStatus | undefined;
    const lagHost = byId.get(portIds(l)[0] ?? "")?.hosts?.[0]?.host ?? l.zabbix_host;
    const members = rxIds(l).flatMap((id) => {
      const o = rxKey.get(id);
      return o ? [{ hostid: o.hostid, name: o.name, hosts: [{ host: lagHost }] }] : [];
    });
    const sources = [...portIds(l).flatMap((id) => byId.get(id) ?? []), ...members];
    for (const p of sources) {
      const r = readings.get(p.hostid + "|" + interfacePrefix(p.name));
      const host = p.hosts?.[0]?.host ?? "";
      const port = p.name.replace(/:[^:]*$/, "").trim();
      const rx = Number(r?.rx), threshold = Number(r?.threshold), clock = Number(r?.clock);
      const historyType = r?.historyType;
      if (r?.rxItemId && historyType !== undefined && Number.isFinite(rx) && Number.isFinite(threshold) && Number.isFinite(clock) && Number.isFinite(historyType)) {
        linkSamples.push({ rx, threshold, clock, rxItemId: r.rxItemId, historyType, host, port });
      }
      // Other end of the same cable: only for repair comparison, never for status or the low-signal list.
      const pair = ends(l);
      const farHost = pair.length === 2 && pair.includes(host) ? pair.find((name) => name !== host) : undefined;
      const farId = farHost ? hostIdByName.get(farHost) : undefined;
      if (farHost && farId && r?.rxItemId) {
        const other = matchFarPort(p.name, switchSite(host), switchSite(farHost), rxByHost.get(p.hostid) ?? [], rxByHost.get(farId) ?? [], sites);
        const fr = other ? readings.get(farId + "|" + interfacePrefix(other.name)) : undefined;
        const frx = Number(fr?.rx), fclock = Number(fr?.clock), fth = Number(fr?.threshold ?? 0);
        if (other && fr?.rxItemId && fr.historyType !== undefined && Number.isFinite(frx) && Number.isFinite(fclock) && fclock > 0) {
          farSamples.push({
            rx: frx, threshold: Number.isFinite(fth) ? fth : 0, clock: fclock, rxItemId: fr.rxItemId, historyType: fr.historyType,
            host: farHost, port: other.name.replace(/:[^:]*$/, "").trim(),
            // -40 is the module's "no light" floor, not a reading to present as the repaired signal.
            ...(frx <= -40 ? { hasReading: false } : {}),
          });
        }
      }
      const st = attenuationStatus(r);
      if (!st) continue;
      combined = combineStatus(combined, st);
      if (st.state === "down" || st.state === "degraded")
        low.push({ linkId: l.id, host, port, rx, threshold, state: st.state });
    }
    for (const f of farSamples) if (!linkSamples.some((s) => s.rxItemId === f.rxItemId)) linkSamples.push(f);
    if (linkSamples.length) samples[String(l.id)] = linkSamples;
    if (combined) byLink[String(l.id)] = combined;
  }
  return { byLink, low, samples };
}

/** ECI and Datacom repair readings only: Rx of the same ECI OSC/ODU port, and the input power of each saved OLP route. Never used for link status. */
export async function getDwdmRx(links: Link[]) {
  const { eciRxKey } = await import("@/lib/optical-status");
  type Sample = import("@/lib/outages").RepairOpticalSample;
  type Item = { itemid: string; hostid: string; name: string; key_: string; lastvalue: string; lastclock: string; value_type: string; hosts?: { host: string }[] };
  const samples: Record<string, Sample[]> = {};
  const c = cfg();
  const olp = (l: Link) => (l.monitor_kind === "olp_power" ? olpItemIds(l.zabbix_item) ?? [] : []);
  const dci = (l: Link) => (l.monitor_kind === "dci_osc_pair" ? dciOscPairIds(l.zabbix_item) ?? [] : []);
  const port = (l: Link) => ((l.monitor_kind ?? "interface") === "interface" && /^\d+$/.test(l.zabbix_item.trim()) ? [l.zabbix_item.trim()] : []);
  const ids = [...new Set(links.flatMap((l) => [...olp(l), ...dci(l), ...port(l)]))];
  if (!c || !ids.length) return samples;
  const output = ["itemid", "hostid", "name", "key_", "lastvalue", "lastclock", "value_type"];
  const saved = (await call(c, "item.get", { output, itemids: ids, selectHosts: ["host"] })) as Item[];
  const byId = new Map(saved.map((i) => [i.itemid, i]));
  const eciHosts = [...new Set(saved.filter((i) => eciRxKey(i.key_)).map((i) => i.hostid))];
  const rx = eciHosts.length
    ? ((await call(c, "item.get", { output, hostids: eciHosts, search: { key_: ["apolloTrRxPower", "dwdmECI.osc.rxPower"] }, searchByAny: true, filter: { status: 0 } })) as Item[])
    : [];
  const dciHosts = [...new Set(saved.filter((i) => dmosRxKey(i.key_) || olpSignalRxKey(i.key_)).map((i) => i.hostid))];
  const dciRx = dciHosts.length
    ? ((await call(c, "item.get", { output, hostids: dciHosts, search: { key_: ["dwdmDMOS.osc.rxPower", "dwdmDMOS.olp.line1InputPower", "dwdmDMOS.olp.line2InputPower"] }, searchByAny: true, filter: { status: 0 } })) as Item[])
    : [];
  const sample = (i: Item, host: string, threshold: number): Sample | undefined => {
    const value = Number(i.lastvalue), clock = Number(i.lastclock), historyType = Number(i.value_type);
    if (!Number.isFinite(value) || !Number.isFinite(clock) || clock <= 0 || !Number.isFinite(historyType)) return undefined;
    return { rx: value, threshold, clock, rxItemId: i.itemid, historyType, host, port: i.name };
  };
  for (const l of links) {
    const found: Sample[] = [];
    const pairs = olp(l);
    for (let n = 0; n < pairs.length; n += 2) {
      const input = byId.get(pairs[n] ?? ""), limit = Number(byId.get(pairs[n + 1] ?? "")?.lastvalue);
      const host = input?.hosts?.[0]?.host;
      if (!input || !host || host !== l.zabbix_host || !/inputPowerLine[12]|^dwdmDMOS\.olp\.line[12]InputPower\[\d+,\d+,\d+\]$/i.test(input.key_)) continue;
      const s = sample(input, host, Number.isFinite(limit) ? limit : 0);
      if (s) found.push(s);
    }
    for (const id of port(l)) {
      const status = byId.get(id), eciKey = status ? eciRxKey(status.key_) : "", dciKey = status ? dmosRxKey(status.key_) || olpSignalRxKey(status.key_) : "";
      const key = eciKey || dciKey;
      const host = status?.hosts?.[0]?.host;
      if (!status || !key || !host || host !== l.zabbix_host.trim()) continue;
      const match = (eciKey ? rx : dciRx).filter((r) => r.hostid === status.hostid && r.key_ === key);
      const s = match.length === 1 && match[0] ? sample(match[0], host, 0) : undefined;
      if (s) found.push(s);
    }
    const dciIds = dci(l), dciHosts = dciOscPairHosts(l.zabbix_host);
    for (let n = 0; n < dciIds.length; n++) {
      const id = dciIds[n] ?? "";
      const status = byId.get(id), key = status ? dmosRxKey(status.key_) : "";
      const host = status?.hosts?.[0]?.host;
      if (!status || !key || !host || host !== dciHosts?.[n]) continue;
      const match = dciRx.filter((r) => r.hostid === status.hostid && r.key_ === key);
      const s = match.length === 1 && match[0] ? sample(match[0], host, 0) : undefined;
      if (s) found.push(s);
    }
    if (found.length) samples[String(l.id)] = found;
  }
  return samples;
}

/** Padtec repair readings only: Pin of the same card/Line (Loss) or card/SFP (SPVL) as each saved alarm. Never used for link status. */
export async function getPadtecPin(links: Link[]) {
  const { padtecPinKey, padtecSpvlPinKey } = await import("@/lib/optical-status");
  const samples: Record<string, import("@/lib/outages").RepairOpticalSample[]> = {};
  const c = cfg();
  const alarmIds = (l: Link) => l.monitor_kind === "padtec_loss"
    ? (/^\d+$/.test(l.zabbix_item.trim()) ? [l.zabbix_item.trim()] : [])
    : [...new Set(l.zabbix_item.split(",").map((s) => s.trim()).filter((id) => /^\d+$/.test(id)))];
  const pinKey = (l: Link, key: string) => (l.monitor_kind === "padtec_loss" ? padtecPinKey(key) : padtecSpvlPinKey(key));
  const wanted = links.filter((l) => (l.monitor_kind === "padtec_loss" || l.monitor_kind === "padtec_spvl") && alarmIds(l).length);
  if (!c || !wanted.length) return samples;
  const alarms = (await call(c, "item.get", {
    output: ["itemid", "hostid", "key_"], itemids: [...new Set(wanted.flatMap(alarmIds))], selectHosts: ["host"],
  })) as { itemid: string; hostid: string; key_: string; hosts?: { host: string }[] }[];
  const valid = alarms.filter((a) => a.hosts?.some((h) => h.host === PADTEC_HOST));
  if (!valid.length) return samples;
  const pins = (await call(c, "item.get", {
    output: ["itemid", "hostid", "name", "key_", "lastvalue", "lastclock", "value_type"],
    hostids: [...new Set(valid.map((a) => a.hostid))], search: { key_: ["pinLine", "PinSFP"] }, searchByAny: true, filter: { status: 0 },
  })) as { itemid: string; hostid: string; name: string; key_: string; lastvalue: string; lastclock: string; value_type: string }[];
  const alarmById = new Map(valid.map((a) => [a.itemid, a]));
  for (const l of wanted) {
    const linkSamples: import("@/lib/outages").RepairOpticalSample[] = [];
    for (const id of alarmIds(l)) {
      const alarm = alarmById.get(id);
      const key = alarm ? pinKey(l, alarm.key_) : "";
      if (!alarm || !key) continue;
      const match = pins.filter((p) => p.hostid === alarm.hostid && p.key_.toLowerCase() === key);
      const pin = match.length === 1 ? match[0] : undefined;
      if (!pin || linkSamples.some((s) => s.rxItemId === pin.itemid)) continue;
      const rx = Number(pin.lastvalue), clock = Number(pin.lastclock), historyType = Number(pin.value_type);
      if (!Number.isFinite(rx) || !Number.isFinite(clock) || clock <= 0 || !Number.isFinite(historyType)) continue;
      // Cards publish 0 when they do not report power and -40 when there is no light. Keep the item for history, never show either as a reading.
      linkSamples.push({
        rx, threshold: 0, clock, rxItemId: pin.itemid, historyType, host: PADTEC_HOST, port: pin.name,
        ...(rx === 0 || rx <= -40 ? { hasReading: false } : {}),
      });
    }
    if (linkSamples.length) samples[String(l.id)] = linkSamples;
  }
  return samples;
}
