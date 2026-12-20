import { grafanaCatalog } from "@/lib/grafana-catalog";
import { compareSignal48h, grafanaPeriod, opticalReading, type OpticalItem, type SummaryResult, type OpticalHistory } from "@/lib/grafana-summary";
import { queryZabbix } from "./zabbix.server";

async function resolveItems() {
  const hosts = await queryZabbix("host.get", { output: ["hostid", "host"], filter: { host: [...new Set(grafanaCatalog.map((r) => r.host))] } }) as { hostid: string; host: string }[];
  const items = hosts.length ? await queryZabbix("item.get", { hostids: hosts.map((h) => h.hostid), output: ["itemid", "hostid", "name", "key_", "units", "lastvalue", "lastclock", "status", "state", "value_type"], filter: { name: [...new Set(grafanaCatalog.map((r) => r.item))] } }) as OpticalItem[] : [];
  return (host: string, name: string) => {
    const id = hosts.find((h) => h.host === host)?.hostid;
    const matches = items.filter((i) => i.hostid === id && i.name === name);
    return matches.length === 1 ? matches[0] : undefined;
  };
}
export async function readGrafanaSummary(minutes = 2880): Promise<SummaryResult> {
  const now = Math.floor(Date.now() / 1000);
  try {
    const find = await resolveItems();
    const rows: SummaryResult["rows"] = [];
    // Limit requests within this invocation, without shared caches or queues.
    for (let offset = 0; offset < grafanaCatalog.length; offset += 4) {
      rows.push(...await Promise.all(grafanaCatalog.slice(offset, offset + 4).map(async (row) => {
        const item = find(row.host, row.item);
        const reading = opticalReading(item, now);
        let comparison = compareSignal48h([], reading, now, minutes);
        if (item && reading.state === "reading" && ["0", "3"].includes(item.value_type)) {
          try {
            const history = await queryZabbix("history.get", { output: ["clock", "value"], history: Number(item.value_type), itemids: [item.itemid], time_from: now - grafanaPeriod(minutes).minutes * 60, time_till: now, sortfield: "clock", sortorder: "ASC", limit: 2000 }) as { clock: string; value: string }[];
            const points = history.filter((p) => p.value.trim()).map((p) => ({ clock: Number(p.clock), value: Number(p.value) / (item.units === "mdBm" ? 1000 : 1) }));
            comparison = compareSignal48h(points, reading, now, minutes);
          } catch { /* Keep the current reading even when this port has no history. */ }
        }
        return { ...row, ...reading, itemid: item?.itemid ?? null, comparison };
      })));
    }
    return { updatedAt: now, error: "", rows };
  } catch {
    return { updatedAt: now, error: "Não foi possível consultar o Zabbix. Confira a conexão da VM.", rows: [] };
  }
}
export async function readGrafanaHistory(id: string, minutes = 2880): Promise<OpticalHistory> {
  const to = Math.floor(Date.now() / 1000), from = to - grafanaPeriod(minutes).minutes * 60;
  const empty = { points: [], from, to, partial: false };
  const row = grafanaCatalog.find((r) => r.id === id);
  if (!row) return { ...empty, error: "Leitura não cadastrada neste resumo." };
  try {
    const find = await resolveItems();
    const item = find(row.host, row.item);
    if (!item || !["0", "3"].includes(item.value_type) || !["dBm", "mdBm"].includes(item.units)) return { ...empty, error: "Item óptico não encontrado ou unidade indisponível no Zabbix." };
    const limit = 2000;
    const history = await queryZabbix("history.get", { output: ["clock", "value"], history: Number(item.value_type), itemids: [item.itemid], time_from: from, time_till: to, sortfield: "clock", sortorder: "DESC", limit }) as { clock: string; value: string }[];
    const points = history.filter((p) => p.value.trim()).map((p) => ({ clock: Number(p.clock), value: Number(p.value) / (item.units === "mdBm" ? 1000 : 1) })).filter((p) => Number.isFinite(p.clock) && Number.isFinite(p.value) && p.clock >= from && p.clock <= to).sort((a, b) => a.clock - b.clock);
    return { ...empty, points, partial: history.length >= limit, error: "" };
  } catch { return { ...empty, error: "Não foi possível consultar o histórico desta porta." }; }
}
