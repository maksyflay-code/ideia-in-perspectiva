export const grafanaPeriods = [
  { minutes: 2880, label: "48 horas" }, { minutes: 1440, label: "24 horas" },
  { minutes: 720, label: "12 horas" }, { minutes: 360, label: "6 horas" },
  { minutes: 60, label: "Última hora" }, { minutes: 30, label: "30 minutos" },
] as const;
export function grafanaPeriod(value: unknown) {
  return grafanaPeriods.find((p) => p.minutes === Number(value)) ?? grafanaPeriods[0];
}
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
export type SignalComparison = { state: "improved" | "worsened" | "unchanged" | "unavailable"; delta: number | null; baseline: { clock: number; value: number } | null };
export function compareSignal48h(points: { clock: number; value: number }[], current: OpticalReading, now: number, minutes = 2880): SignalComparison {
  const empty: SignalComparison = { state: "unavailable", delta: null, baseline: null };
  if (current.state !== "reading" || current.value === null || current.clock === null || current.clock > now || now - current.clock > 300) return empty;
  const currentClock = current.clock;
  const baseline = points.filter((p) => Number.isFinite(p.value) && Number.isFinite(p.clock) && p.value !== 0 && p.value > -40 && p.clock >= now - grafanaPeriod(minutes).minutes * 60 && p.clock < currentClock).sort((a, b) => a.clock - b.clock)[0];
  if (!baseline) return empty;
  // Compare the same two-decimal precision displayed to the operator.
  const delta = (Math.round(current.value * 100) - Math.round(baseline.value * 100)) / 100;
  return { state: delta > 0 ? "improved" : delta < 0 ? "worsened" : "unchanged", delta, baseline };
}
export type SummaryRow = OpticalReading & { id: string; family: string; host: string; item: string; title: string; itemid: string | null; comparison: SignalComparison };
/** Ports whose input power changed in the period: the largest loss first, then the largest gain. */
export function changedSignals(rows: SummaryRow[]) {
  const pick = (state: "worsened" | "improved") => rows.filter((r) => r.comparison?.state === state && r.comparison.delta !== null)
    .sort((x, y) => Math.abs(y.comparison.delta ?? 0) - Math.abs(x.comparison.delta ?? 0));
  return { worsened: pick("worsened"), improved: pick("improved") };
}
export type SummaryResult = { rows: SummaryRow[]; updatedAt: number; error: string };
export type OpticalHistory = { points: { clock: number; value: number }[]; from: number; to: number; partial: boolean; error: string };
