export type OpticalState = "reading" | "no-light" | "unavailable";
export type OpticalItem = { itemid: string; name: string; hostid: string; key_: string; units: string; lastvalue: string; lastclock: string; status: string; state: string; value_type: string };
export type OpticalReading = { state: OpticalState; value: number | null; clock: number | null };
// Light is a measurement, not proof that a monitored cable is up/down.
export function opticalReading(item: OpticalItem | undefined, now: number): OpticalReading {
  if (!item || item.status !== "0" || item.state !== "0" || !item.lastvalue.trim() || !item.lastclock.trim()) return { state: "unavailable", value: null, clock: null };
  const clock = Number(item.lastclock), raw = Number(item.lastvalue);
  if (!Number.isFinite(raw) || !Number.isFinite(clock) || clock <= 0 || clock > now || now - clock > 300 || !["dBm", "mdBm"].includes(item.units)) return { state: "unavailable", value: null, clock: clock > 0 ? clock : null };
  const value = item.units === "mdBm" ? raw / 1000 : raw;
  if (value === 0) return { state: "unavailable", value: null, clock };
  return { state: value <= -40 ? "no-light" : "reading", value, clock };
}
export type SummaryRow = OpticalReading & { id: string; family: string; host: string; item: string; title: string; itemid: string | null };
export type SummaryResult = { rows: SummaryRow[]; updatedAt: number; error: string };
export type OpticalHistory = { points: { clock: number; value: number }[]; from: number; to: number; partial: boolean; error: string };
