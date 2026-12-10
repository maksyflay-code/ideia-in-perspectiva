import type { LinkStatus } from "./link-status";

/** Margin (dB) above the switch's own Rx-low threshold that counts as attenuated. */
export const ATTENUATION_MARGIN_DB = 3;

/** "Interface X - DESC: Operational status" -> "Interface X - DESC" (same port on the same host). */
export function interfacePrefix(name: string) {
  const i = name.lastIndexOf(":");
  return (i > 0 ? name.slice(0, i) : name).trim().toLowerCase();
}

export type OpticalReading = { rx?: string | undefined; threshold?: string | undefined; clock?: string | undefined };

/** Rx at or below the module's own low threshold = red; within the margin above it = attenuated (yellow). */
export function attenuationStatus(r: OpticalReading | undefined, now = Date.now(), margin = ATTENUATION_MARGIN_DB): LinkStatus | undefined {
  if (!r?.rx || !r.threshold) return undefined;
  const rx = Number(r.rx), th = Number(r.threshold);
  if (!Number.isFinite(rx) || !Number.isFinite(th) || th === 0) return undefined;
  if (Number(r.clock ?? 0) <= 0 || now / 1000 - Number(r.clock) > 600) return { state: "unknown", message: "Potência óptica sem leitura recente" };
  const txt = `Rx ${rx.toFixed(1)} dBm · limite ${th.toFixed(1)} dBm`;
  if (rx <= th) return { state: "down", message: `Sinal abaixo do limite · ${txt}` };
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

/** A DWDM span on the route map takes the worst status of the switch links riding through it. */
export function carrierStatus(list: { label: string; status: LinkStatus | undefined }[]): LinkStatus | undefined {
  for (const state of ["down", "degraded"] as const) {
    const hit = list.filter((x) => x.status?.state === state);
    if (hit.length) return { state, message: hit.map((x) => `${x.label}: ${x.status!.message}`).join(" · ") };
  }
  return list.some((x) => x.status?.state === "up") ? { state: "up", message: "Ligações que passam aqui estão normais" } : undefined;
}
