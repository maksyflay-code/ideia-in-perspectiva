import type { LinkStatus } from "./link-status";

/** Margin (dB) above the switch's own Rx-low threshold that counts as attenuated. */
export const ATTENUATION_MARGIN_DB = 3;

/** "Interface X - DESC: Operational status" -> "Interface X - DESC" (same port on the same host). */
export function interfacePrefix(name: string) {
  const i = name.lastIndexOf(":");
  return (i > 0 ? name.slice(0, i) : name).trim().toLowerCase();
}

export type OpticalReading = { rx?: string | undefined; threshold?: string | undefined; clock?: string | undefined };

/** Rx never turns a link red: at/below the threshold or within the margin above it = attenuated (blue). Red is only a down port. */
export function attenuationStatus(r: OpticalReading | undefined, now = Date.now(), margin = ATTENUATION_MARGIN_DB): LinkStatus | undefined {
  if (!r?.rx || !r.threshold) return undefined;
  const rx = Number(r.rx), th = Number(r.threshold);
  if (!Number.isFinite(rx) || !Number.isFinite(th) || th === 0) return undefined;
  if (Number(r.clock ?? 0) <= 0 || now / 1000 - Number(r.clock) > 600) return { state: "unknown", message: "Potência óptica sem leitura recente" };
  const txt = `Rx ${rx.toFixed(1)} dBm · limite ${th.toFixed(1)} dBm`;
  if (rx <= th) return { state: "degraded", message: `Sinal abaixo do limite · ${txt}` };
  if (rx - th <= margin) return { state: "degraded", message: `Sinal óptico atenuado · ${txt}` };
  return { state: "up", message: `Sinal óptico normal · ${txt}` };
}

/** Worst of port status and attenuation: a down port always wins. */
export function combineStatus(port: LinkStatus | undefined, att: LinkStatus | undefined): LinkStatus | undefined {
  if (!att) return port;
  if (port?.state === "down") return port;
  if (att.state === "down" || att.state === "degraded") return att;
  return port && port.state !== "up" ? port : att;
}

export type LowPort = { linkId: number; host: string; port: string; rx: number; threshold: number; state: "down" | "degraded" };
/** Worst margin first: below-threshold ports, then the ones closest to their threshold. */
export function sortLowPorts(list: LowPort[]) {
  return [...list].sort((a, b) => (a.rx - a.threshold) - (b.rx - b.threshold));
}
