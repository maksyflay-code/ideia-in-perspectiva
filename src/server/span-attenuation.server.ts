import type { Db } from "./db.server";
import type { Link, Pop } from "@/lib/network.types";
import type { RepairOpticalSample } from "@/lib/outages";
import { rxDrop, type SpanPort, type SpanResult } from "@/lib/attenuation-path";
import { maximumRxBetween } from "./outages.server";

/** Read-only: current Rx of each port of the chosen links against its own maximum in the period. Never changes status or outages. */
export async function readSpanAttenuation(db: Db, linkIds: number[], minutes: number, now = Math.floor(Date.now() / 1000)): Promise<SpanResult> {
  const pops = db.prepare("SELECT * FROM pops").all() as Pop[];
  const wanted = new Set(linkIds);
  const links = (db.prepare("SELECT * FROM links ORDER BY id").all() as Link[]).filter((l) => wanted.has(l.id));
  const z = await import("./zabbix.server");
  const { filterNetwork } = await import("@/lib/map-layout");
  const sw = filterNetwork({ pops, links, channels: [] }, "sw").links.filter((l) => l.zabbix_item.trim() && (l.monitor_kind ?? "interface").startsWith("interface"));
  let samples: Record<string, RepairOpticalSample[]> = {};
  let failed = 0;
  try { samples = (await z.getAttenuation(sw, pops)).samples; } catch { failed++; }
  try { samples = { ...samples, ...(await z.getPadtecPin(links)) }; } catch { failed++; }
  try { samples = { ...(await z.getDwdmRx(links)), ...samples }; } catch { failed++; }
  const from = now - minutes * 60;
  const jobs = links.flatMap((l) => (samples[String(l.id)] ?? []).map((sample) => ({ linkId: l.id, sample })));
  const ports = new Map<number, SpanPort[]>();
  for (let i = 0; i < jobs.length; i += 4) {
    await Promise.all(jobs.slice(i, i + 4).map(async ({ linkId, sample }) => {
      const fresh = Number.isFinite(sample.clock) && sample.clock <= now && now - sample.clock <= 600;
      const valid = fresh && sample.hasReading !== false && Number.isFinite(sample.rx) && sample.rx !== 0;
      const state: SpanPort["state"] = !valid ? (fresh && Number.isFinite(sample.rx) && sample.rx <= -40 ? "no-light" : "unavailable") : sample.rx <= -40 ? "no-light" : "reading";
      const current = state === "reading" ? sample.rx : null;
      let maximum: SpanPort["maximum"] = null;
      // The -40 floor, not the module's alarm limit: an attenuated port must still show its real earlier level.
      try { maximum = await maximumRxBetween(sample.rxItemId, sample.historyType, 0, from, now); } catch { failed++; }
      const list = ports.get(linkId) ?? [];
      list.push({ rxItemId: sample.rxItemId, host: sample.host, port: sample.port, state, current, clock: fresh ? sample.clock : null, maximum, drop: rxDrop(current, maximum?.rx ?? null) });
      ports.set(linkId, list);
    }));
  }
  return {
    spans: links.map((l) => ({ linkId: l.id, ports: (ports.get(l.id) ?? []).sort((a, b) => `${a.host} ${a.port}`.localeCompare(`${b.host} ${b.port}`)) })),
    updatedAt: now,
    error: failed ? "Parte das leituras não pôde ser consultada no Zabbix" : "",
  };
}
