import type { InterfaceItem, LinkStatus } from "./link-status";

export const OLP_KIND = "olp_power" as const;
/** Input power from the very same OLP slot and Line as the saved signal-state item. */
export function olpSignalRxKey(key: string): string {
  const match = /^(dwdmDMOS\.olp\.line[12])SignalStatus(\[\d+,\d+,\d+\])$/i.exec(key);
  return match ? `${match[1]}InputPower${match[2]}` : "";
}
/** Reverse mapping for existing power-based registrations on the new DMOS template. */
export function olpInputSignalKey(key: string): string {
  const match = /^(dwdmDMOS\.olp\.line[12])InputPower(\[\d+,\d+,\d+\])$/i.exec(key);
  return match ? `${match[1]}SignalStatus${match[2]}` : "";
}
/** zabbix_item holds input,threshold pairs: four ids for both routes, or two ids for one route drawn as its own line. */
export function olpItemIds(value: string) {
  const ids = value.split(",").map((s) => s.trim());
  return (ids.length === 4 || ids.length === 2) && ids.every((id) => /^\d+$/.test(id)) ? ids : null;
}

/** Red when either protected route loses light: both routes matter, so any break is a failure. */
export function olpStatus(items: (InterfaceItem | undefined)[], host: string, now = Date.now()): LinkStatus {
  const values = items.map((i) => {
    if (!i || !i.hosts.some((h) => h.host === host) || i.status !== "0" || i.state !== "0") return null;
    if (Number(i.lastclock) <= 0 || now / 1000 - Number(i.lastclock) > 300) return null;
    const n = Number(i.lastvalue);
    return Number.isFinite(n) ? n : null;
  });
  if (values.length === 2 && values.every((v) => v !== null)) {
    const [inp, th] = values as number[];
    return inp! < th! ? { state: "down", message: "Rota sem luz" } : { state: "up", message: "Rota com luz" };
  }
  if (values.length !== 4 || values.some((v) => v === null)) return { state: "unknown", message: "Proteção óptica sem leitura válida nos últimos 5 minutos" };
  const [in1, th1, in2, th2] = values as number[];
  const lost1 = in1! < th1!, lost2 = in2! < th2!;
  if (lost1 && lost2) return { state: "down", message: "As duas rotas da proteção sem luz" };
  if (lost1) return { state: "down", message: "Rota da Line 1 sem luz · tráfego pela Line 2" };
  if (lost2) return { state: "down", message: "Rota da Line 2 sem luz · tráfego pela Line 1" };
  return { state: "up", message: "As duas rotas da proteção com luz" };
}
