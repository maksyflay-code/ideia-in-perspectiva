import { DMOS_OSC_STATE_KEY, interfaceStatus, type InterfaceItem, type LinkStatus } from "./link-status";

/** Two confirmed Datacom OSC operational items, one per endpoint, in the same order as their hosts. */
export function dciOscPairIds(value: string): [string, string] | null {
  const ids = value.split(",").map((s) => s.trim());
  return ids.length === 2 && new Set(ids).size === 2 && ids.every((id) => /^\d+$/.test(id)) ? [ids[0]!, ids[1]!] : null;
}

export function dciOscPairHosts(value: string): [string, string] | null {
  const hosts = value.split(",").map((s) => s.trim());
  return hosts.length === 2 && new Set(hosts).size === 2 && hosts.every((host) => /^dci-datacom-[a-z0-9-]+$/i.test(host))
    ? [hosts[0]!, hosts[1]!] : null;
}

/** Any confirmed OSC down fails the span; an unavailable side never proves recovery. */
export function dciOscPairStatus(items: (InterfaceItem | undefined)[], hosts: string[], now = Date.now()): LinkStatus {
  if (items.length !== 2 || hosts.length !== 2) return { state: "unknown", message: "Cadastre os dois OSC confirmados, um por ponta" };
  const states = items.map((item, index) => interfaceStatus(item && DMOS_OSC_STATE_KEY.test(item.key_) ? item : undefined, hosts[index] ?? "", now));
  const down = states.find((state) => state.state === "down");
  if (down) return { state: "down", message: "OSC caído em uma das pontas confirmadas" };
  if (states.some((state) => state.state !== "up")) return { state: "unknown", message: "Uma das pontas do OSC está sem leitura válida" };
  return { state: "up", message: "OSC das duas pontas ativo" };
}

/** Rx item of the same DMOS OSC unit as its operational-status item; never a different port. */
export function dmosRxKey(statusKey: string): string {
  const match = /^(dwdmDMOS\.osc\.)\w*oper\w*(\[[^\]]+\])$/i.exec(statusKey);
  return match ? `${match[1]}rxPower${match[2]}` : "";
}
