import { DMOS_OLP_STATE_KEY, interfaceStatus, type InterfaceItem, type LinkStatus } from "./link-status";
import { olpSignalRxKey } from "./olp-status";

export type DciOlpItem = InterfaceItem & { name: string };
export type DciOlpRow = {
  host: string; itemId: string; name: string; line: string; slot: string;
  status: LinkStatus; rxItemId: string | null; rx: number | null;
  registered: number[]; sourceExists: boolean;
};
export type DciOlpReview = {
  rows: DciOlpRow[];
  missing: { linkId: number; from: string; to: string; notes: string; missingIds: string[] }[];
};
export type DciOlpSaved = { linkId: number; created: boolean; message: string };

/** Only the saved host, OLP slot and Line identify its input power. */
export function dciOlpRow(item: DciOlpItem, items: DciOlpItem[], now = Date.now()): DciOlpRow | null {
  if (!DMOS_OLP_STATE_KEY.test(item.key_)) return null;
  const host = item.hosts.find((h) => /^dci-datacom-/i.test(h.host))?.host;
  if (!host) return null;
  const line = /\.line([12])SignalStatus/i.exec(item.key_)?.[1] ?? "";
  const slot = /\[([^\]]+)\]$/.exec(item.key_)?.[1]?.replaceAll(",", "/") ?? "";
  const key = olpSignalRxKey(item.key_);
  const readings = items.filter((i) => i.key_ === key && i.hosts.some((h) => h.host === host));
  const input = readings.length === 1 ? readings[0] : undefined;
  const value = Number(input?.lastvalue), clock = Number(input?.lastclock);
  const fresh = input && input.lastvalue.trim() !== "" && input.status === "0" && input.state === "0" && Number.isFinite(value) && Number.isFinite(clock) && clock > 0 && clock <= now / 1000 && now / 1000 - clock <= 300;
  return { host, itemId: item.itemid, name: item.name, line, slot, status: interfaceStatus(item, host, now), rxItemId: input?.itemid ?? null, rx: fresh ? value : null, registered: [], sourceExists: false };
}