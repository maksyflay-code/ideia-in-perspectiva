/**
 * Browser-safe pairing of a switch port with the port on the other end of the same registered link.
 * The link registration proves the two switches are adjacent; the port labels only choose which port.
 * Anything ambiguous returns null, so a far-end reading is never guessed.
 */
export type RxPort = { itemid: string; name: string };

const norm = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** "sw-capimgrosso" → "CAPIMGROSSO". */
export const switchSite = (host: string) => norm(host.replace(/^sw-/i, ""));

function label(name: string) {
  const head = name.includes(":") ? name.slice(0, name.lastIndexOf(":")) : name;
  const i = head.indexOf(" - ");
  return i >= 0 ? head.slice(i + 3).trim().toUpperCase() : "";
}

type Parsed = { raw: string; base: string; speed: string; index: string };

/** "IRARA-10G1" → base IRARA, speed 10, index 1; "LAMARAO-02" → index 2; "CAMPO-FORMOSO" → no index. */
function parse(name: string): Parsed {
  const text = label(name);
  const m = /^(.*?)[-_ ]?(?:(\d+)G)?[-_ ]?0*(\d*)$/.exec(text);
  return { raw: norm(text), base: norm(m?.[1] ?? text), speed: m?.[2] ?? "", index: m?.[3] ?? "" };
}

/** Does this port label point at `site`? Short forms ("CAPIM" for CAPIMGROSSO) count only when no other switch owns that exact name. */
function pointsAt(port: Parsed, site: string, sites: string[]) {
  if (!port.base || !site) return false;
  if (port.raw === site) return true;
  // "BONFIM2" on a neighbour is the switch sw-bonfim2, not the second port towards sw-bonfim.
  if (sites.includes(port.raw)) return false;
  if (port.base === site) return true;
  // Only abbreviations of the site name; a longer label ("VILACARDOSO-CABO-NOVO") may be a different cable.
  return port.base.length >= 4 && site.startsWith(port.base) && !sites.includes(port.base);
}

const sameLane = (a: Parsed, b: Parsed) => a.index === b.index && (!a.speed || !b.speed || a.speed === b.speed);

/**
 * `localName` is the Rx item of the local port; `localRx`/`farRx` are every Rx item of each switch.
 * Pairs when each side has a single port towards the other, or when exactly one port per side shares the same number.
 */
export function matchFarPort(
  localName: string, localSite: string, farSite: string,
  localRx: RxPort[], farRx: RxPort[], sites: string[],
): RxPort | null {
  const me = parse(localName);
  if (!pointsAt(me, farSite, sites)) return null;
  const towardsFar = localRx.map((item) => parse(item.name)).filter((p) => pointsAt(p, farSite, sites));
  const towardsMe = farRx.map((item) => ({ item, parsed: parse(item.name) })).filter((p) => pointsAt(p.parsed, localSite, sites));
  if (towardsFar.length === 1 && towardsMe.length === 1) return towardsMe[0]?.item ?? null;
  if (towardsFar.filter((p) => sameLane(p, me)).length !== 1) return null;
  const match = towardsMe.filter((p) => sameLane(p.parsed, me));
  return match.length === 1 ? match[0]?.item ?? null : null;
}
