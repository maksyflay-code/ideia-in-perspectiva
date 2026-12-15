/** Browser-safe matching of a LAG to its physical member ports by the label Zabbix shows after " - ". */
const label = (name: string) => {
  const head = name.includes(":") ? name.slice(0, name.lastIndexOf(":")) : name;
  const i = head.indexOf(" - ");
  return (i >= 0 ? head.slice(i + 3) : "").trim().toUpperCase();
};

/** "Interface lag-1 - LAG-MAIRI: Operational status" → "MAIRI"; non-LAG ports return null. */
export function lagBase(portName: string) {
  if (!/interface\s+lag-\d+/i.test(portName)) return null;
  const base = label(portName).replace(/^LAG[-_ ]?/, "");
  return base || null;
}

/** "Interface ten-gigabit-ethernet-1/1/1 - MAIRI1: Optical module rx power" → "MAIRI"; "PICOS-100G1" → "PICOS". */
export function memberBase(rxName: string) {
  if (/interface\s+lag-\d+/i.test(rxName)) return null;
  const base = label(rxName).replace(/[-_ ]?\d+G\d*$/, "").replace(/[-_ ]?\d+$/, "");
  return base || null;
}

export type RxCandidate = { itemid: string; name: string };

export function matchLagMembers(portName: string, rxItems: RxCandidate[]) {
  const base = lagBase(portName);
  if (!base) return [];
  return rxItems.filter((item) => memberBase(item.name) === base);
}
