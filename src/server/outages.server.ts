import { zabbixFrontendUrl } from "@/lib/zabbix-history";
import type { Db } from "@/server/db.server";
import type { Link } from "@/lib/network.types";
import type { LinkStatus } from "@/lib/link-status";
import type { Outage, OutagePort, OutagesResult, OpticalPoint, RepairOpticalSample, ZabbixOutageEvent } from "@/lib/outages";
import { matchOutageEvents, maximumBefore } from "@/lib/outages";
import { queryZabbix } from "@/server/zabbix.server";

type OutageRow = {
  rx_itemid: string;
  before_checked: number;
  id: number;
  link_id: number;
  started_at: number;
  recovered_at: number | null;
  message: string;
  before_rx: number | null;
  before_clock: number | null;
  after_rx: number | null;
  after_clock: number | null;
  threshold: number | null;
  host: string;
  port: string;
  start_eventid: string;
  recovery_eventid: string;
};

type OutagePortRow = {
  outage_id: number;
  before_checked: number;
  rx_itemid: string;
  host: string;
  port: string;
  threshold: number | null;
  before_rx: number | null;
  before_clock: number | null;
  after_rx: number | null;
  after_clock: number | null;
};

const outageColumns = `rx_itemid,before_checked,id,link_id,started_at,recovered_at,message,before_rx,before_clock,after_rx,after_clock,threshold,host,port,start_eventid,recovery_eventid`;
/** A limit of 0 means the switch/card never reported one; it is not a real limit. */
const limit = (value: number | null) => (value === 0 ? null : value);
const point = (rx: number | null, clock: number | null): OpticalPoint | null =>
  rx !== null && clock !== null ? { rx, clock } : null;

function mapPort(row: OutagePortRow): OutagePort {
  return {
    rxItemId: row.rx_itemid,
    host: row.host,
    port: row.port,
    threshold: limit(row.threshold),
    before: point(row.before_rx, row.before_clock),
    beforeIsMaximum: row.before_checked === 2,
    after: point(row.after_rx, row.after_clock),
  };
}

function mapOutage(row: OutageRow, ports: OutagePort[]): Outage {
  return {
    rxItemId: row.rx_itemid,
    beforeIsMaximum: row.before_checked === 2,
    id: row.id,
    linkId: row.link_id,
    startedAt: row.started_at,
    recoveredAt: row.recovered_at,
    startExact: row.start_eventid !== "",
    recoveryExact: row.recovery_eventid !== "",
    message: row.message,
    before: point(row.before_rx, row.before_clock),
    after: point(row.after_rx, row.after_clock),
    threshold: limit(row.threshold),
    host: row.host,
    port: row.port,
    ports,
  };
}

export function readOutages(db: Db): OutagesResult {
  const active = db.prepare(`SELECT ${outageColumns} FROM outages WHERE recovered_at IS NULL ORDER BY started_at DESC`).all() as OutageRow[];
  const recovered = db.prepare(`SELECT ${outageColumns} FROM outages WHERE recovered_at IS NOT NULL ORDER BY recovered_at DESC LIMIT 20`).all() as OutageRow[];
  const rows = [...active, ...recovered];
  const portRows = (rows.length ? db.prepare(`SELECT outage_id,before_checked,rx_itemid,host,port,threshold,before_rx,before_clock,after_rx,after_clock
    FROM outage_ports WHERE outage_id IN (${rows.map(() => "?").join(",")}) ORDER BY host,port`).all(...rows.map((row) => row.id)) : []) as OutagePortRow[];
  const ports = new Map<number, OutagePort[]>();
  for (const row of portRows) {
    const list = ports.get(row.outage_id) ?? [];
    list.push(mapPort(row));
    ports.set(row.outage_id, list);
  }
  const zabbixUrl = zabbixFrontendUrl(process.env["ZABBIX_URL"] || "");
  return {
    ...(zabbixUrl ? { zabbixUrl } : {}),
    active: active.map((row) => mapOutage(row, ports.get(row.id) ?? [])),
    recovered: recovered.map((row) => mapOutage(row, ports.get(row.id) ?? [])),
  };
}

/** Each Rx item owns its before/after values; parallel ports are never merged into one average. */
function savePortSamples(db: Db, outageId: number, samples: RepairOpticalSample[], recovered: boolean) {
  if (!samples.length) return;
  const statement = db.prepare(recovered ? `INSERT INTO outage_ports (
      outage_id,rx_itemid,history_type,threshold,host,port,after_rx,after_clock
    ) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(outage_id,rx_itemid) DO UPDATE SET
      history_type=excluded.history_type,threshold=excluded.threshold,host=excluded.host,port=excluded.port,
      after_rx=COALESCE(outage_ports.after_rx,excluded.after_rx),
      after_clock=COALESCE(outage_ports.after_clock,excluded.after_clock)` : `INSERT INTO outage_ports (
      outage_id,rx_itemid,history_type,threshold,host,port
    ) VALUES (?,?,?,?,?,?)
    ON CONFLICT(outage_id,rx_itemid) DO UPDATE SET
      history_type=excluded.history_type,threshold=excluded.threshold,host=excluded.host,port=excluded.port`);
  for (const sample of samples) {
    const hasReading = sample.hasReading !== false;
    if (recovered) statement.run(
      outageId, sample.rxItemId, sample.historyType, sample.threshold, sample.host, sample.port,
      hasReading ? sample.rx : null, hasReading ? sample.clock : null,
    );
    else statement.run(outageId, sample.rxItemId, sample.historyType, sample.threshold, sample.host, sample.port);
  }
}

/** Backfill a recovered event only with readings captured at or after its recovery time. */
function fillRecoveredSamples(db: Db, linkId: number, samples: RepairOpticalSample[]) {
  const latest = db.prepare(`SELECT id,recovered_at FROM outages WHERE link_id=? AND recovered_at IS NOT NULL
    ORDER BY recovered_at DESC LIMIT 1`).get(linkId) as { id: number; recovered_at: number } | undefined;
  if (!latest) return;
  const recentSamples = samples.filter((sample) => sample.clock >= latest.recovered_at);
  const sample = recentSamples.find((item) => item.hasReading !== false);
  if (sample) {
    db.prepare("UPDATE outages SET after_rx=?,after_clock=? WHERE id=? AND after_rx IS NULL").run(sample.rx, sample.clock, latest.id);
  }
  // Even an unavailable current value identifies the item whose pre-failure history must be queried.
  savePortSamples(db, latest.id, recentSamples, true);
}

/** Message of events that the former rule opened by Rx level while the port was up. */
const LOW_SIGNAL_MESSAGE = "Sinal abaixo do limite";

/**
 * Only a confirmed down opens an outage and only a confirmed up closes it.
 * Unknown/degraded states never fabricate a recovery. The link ID, not its endpoint pair, identifies the cable.
 */
export function syncOutages(
  db: Db,
  links: Link[],
  statuses: Record<string, LinkStatus>,
  samples: Record<string, RepairOpticalSample[]>,
  now = Math.floor(Date.now() / 1000),
) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const openRows = db.prepare("SELECT id,link_id,message FROM outages WHERE recovered_at IS NULL").all() as { id: number; link_id: number; message: string }[];
    const open = new Map(openRows.map((row) => [row.link_id, row.id]));
    const byLevel = new Set(openRows.filter((row) => row.message.startsWith(LOW_SIGNAL_MESSAGE)).map((row) => row.id));
    for (const link of links) {
      const status = statuses[String(link.id)];
      const linkSamples = samples[String(link.id)] ?? [];
      const sample = linkSamples[0];
      let openId = open.get(link.id);
      // Opened by Rx level under the former rule: with the port up it never was an outage, so it is not a repair either.
      if (openId && byLevel.has(openId) && (status?.state === "up" || status?.state === "degraded")) {
        db.prepare("DELETE FROM outage_ports WHERE outage_id=?").run(openId);
        db.prepare("DELETE FROM outages WHERE id=?").run(openId);
        open.delete(link.id);
        openId = undefined;
      }
      if (status?.state === "down") {
        let outageId = openId;
        if (openId) {
          db.prepare("UPDATE outages SET message=? WHERE id=?").run(status.message, openId);
          if (sample) {
            db.prepare("UPDATE outages SET rx_itemid=?,history_type=?,threshold=?,host=?,port=? WHERE id=?").run(
              sample.rxItemId, sample.historyType, sample.threshold, sample.host, sample.port, openId,
            );
          }
        } else {
          const inserted = db.prepare(`INSERT INTO outages (
            link_id,started_at,detected_start_at,message,rx_itemid,history_type,threshold,host,port
          ) VALUES (?,?,?,?,?,?,?,?,?)`).run(
            link.id, now, now, status.message, sample?.rxItemId ?? "", sample?.historyType ?? null,
            sample?.threshold ?? null, sample?.host ?? "", sample?.port ?? "",
          );
          outageId = Number(inserted.lastInsertRowid);
        }
        if (outageId !== undefined) savePortSamples(db, outageId, linkSamples, false);
      } else if (status?.state === "up") {
        if (openId) {
          const afterSample = sample?.hasReading === false ? undefined : sample;
          db.prepare(`UPDATE outages SET recovered_at=?,detected_recovery_at=?,events_checked=0,recovery_eventid='',after_rx=?,after_clock=?,
            rx_itemid=CASE WHEN ?<>'' THEN ? ELSE rx_itemid END,
            history_type=COALESCE(?,history_type),threshold=COALESCE(?,threshold),
            host=CASE WHEN ?<>'' THEN ? ELSE host END,port=CASE WHEN ?<>'' THEN ? ELSE port END
            WHERE id=?`).run(
            now, now, afterSample?.rx ?? null, afterSample?.clock ?? null,
            sample?.rxItemId ?? "", sample?.rxItemId ?? "", sample?.historyType ?? null,
            sample?.threshold ?? null, sample?.host ?? "", sample?.host ?? "",
            sample?.port ?? "", sample?.port ?? "", openId,
          );
          savePortSamples(db, openId, linkSamples, true);
          open.delete(link.id);
        }
      }
      // Old recovered events can still receive missing measurements while the link is degraded or unknown.
      if (status && status.state !== "down" && !openId && linkSamples.length) {
        fillRecoveredSamples(db, link.id, linkSamples);
      }
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

type PendingEventRow = {
  id: number;
  link_id: number;
  started_at: number;
  recovered_at: number | null;
  detected_start_at: number;
  detected_recovery_at: number | null;
  start_eventid: string;
  recovery_eventid: string;
};

/** Resolve real Zabbix problem/recovery clocks, including events that predate the map's first poll. */
export async function syncEventTimes(db: Db, links: Link[]) {
  const pending = db.prepare(`SELECT id,link_id,started_at,recovered_at,
    COALESCE(detected_start_at,started_at) AS detected_start_at,
    COALESCE(detected_recovery_at,recovered_at) AS detected_recovery_at,
    start_eventid,recovery_eventid
    FROM outages WHERE events_checked=0 ORDER BY started_at DESC LIMIT 10`).all() as PendingEventRow[];
  const byLink = new Map(links.map((link) => [link.id, link]));
  for (const row of pending) {
    const link = byLink.get(row.link_id);
    if (!link) continue;
    const opticalIds = db.prepare("SELECT rx_itemid FROM outage_ports WHERE outage_id=?").all(row.id) as { rx_itemid: string }[];
    const itemIds = [...new Set([...link.zabbix_item.split(","), ...opticalIds.map((item) => item.rx_itemid)]
      .map((id) => id.trim()).filter((id) => /^\d+$/.test(id)))];
    let match: ReturnType<typeof matchOutageEvents> = { startedAt: null, startEventId: "", recoveredAt: null, recoveryEventId: "" };
    try {
      if (itemIds.length) {
        const triggers = await queryZabbix("trigger.get", {
          output: ["triggerid"], itemids: itemIds,
        }) as { triggerid: string }[];
        if (triggers.length) {
          const events = await queryZabbix("event.get", {
            output: ["eventid", "objectid", "clock", "value", "r_eventid"],
            objectids: triggers.map((trigger) => trigger.triggerid),
            source: 0,
            object: 0,
            time_from: Math.max(0, row.detected_start_at - 30 * 86400),
            time_till: (row.detected_recovery_at ?? row.detected_start_at) + 120,
            sortfield: ["clock", "eventid"],
            sortorder: "DESC",
            limit: 1000,
          }) as ZabbixOutageEvent[];
          match = matchOutageEvents(events, row.detected_start_at, row.detected_recovery_at);
        }
      }
    } catch {
      // A temporary Zabbix failure leaves the row pending for the next map refresh.
      continue;
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare(`UPDATE outages SET events_checked=1,detected_start_at=?,detected_recovery_at=?,
        started_at=?,start_eventid=?,recovered_at=?,recovery_eventid=? WHERE id=?`).run(
        row.detected_start_at, row.detected_recovery_at,
        match.startedAt ?? row.started_at, match.startEventId || row.start_eventid,
        match.recoveredAt ?? row.recovered_at, match.recoveryEventId || row.recovery_eventid, row.id,
      );
      const recoveredAt = match.recoveredAt ?? row.recovered_at;
      if (recoveredAt !== null) {
        // A reading taken before the real recovery event is still the failure; drop it so a later sample can fill it.
        db.prepare("UPDATE outages SET after_rx=NULL,after_clock=NULL WHERE id=? AND after_clock<?").run(row.id, recoveredAt);
        db.prepare("UPDATE outage_ports SET after_rx=NULL,after_clock=NULL WHERE outage_id=? AND after_clock<?").run(row.id, recoveredAt);
      }
      if (match.startedAt !== null && match.startedAt !== row.started_at) {
        // The previous detection window could contain failed readings; redo both histories at the real event clock.
        db.prepare("UPDATE outages SET before_rx=NULL,before_clock=NULL,before_checked=0 WHERE id=?").run(row.id);
        db.prepare("UPDATE outage_ports SET before_rx=NULL,before_clock=NULL,before_checked=0 WHERE outage_id=?").run(row.id);
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
}

const BEFORE_WINDOW_SECONDS = 48 * 60 * 60;

/** Maximum valid Rx within 48 hours before the failure; never use failed/no-light readings. */
async function lastHealthyBefore(rxItemId: string, historyType: number, threshold: number, startedAt: number) {
  return maximumRxBetween(rxItemId, historyType, threshold, Math.max(0, startedAt - BEFORE_WINDOW_SECONDS), startedAt);
}

/** Highest valid Rx of one item between two instants, read from its own Zabbix history. */
export async function maximumRxBetween(rxItemId: string, historyType: number, threshold: number, from: number, startedAt: number) {
  const history = await queryZabbix("history.get", {
    output: "extend",
    history: historyType,
    itemids: [rxItemId],
    time_from: from,
    time_till: startedAt,
    sortfield: "clock",
    sortorder: "DESC",
    limit: 6000,
  }) as { clock: string; value: string }[];
  // Without a real limit (0), accept any reading above the no-light floor, except the 0 some cards publish for "no reading".
  const floor = threshold === 0 ? -40 : threshold;
  const readings = history
    .filter((entry) => entry.value !== "")
    .map((entry) => ({ clock: Number(entry.clock), value: Number(entry.value) }))
    .filter((entry) => Number.isFinite(entry.clock) && entry.clock >= from && entry.clock <= startedAt);
  return maximumBefore(readings, (value) => {
    if (!Number.isFinite(value) || (threshold === 0 && value === 0)) return null;
    return value > floor;
  });
}

export async function fillBeforeSignals(db: Db) {
  // Recheck references saved under the former, wider window without touching recovery readings.
  db.prepare(`UPDATE outage_ports SET before_rx=NULL,before_clock=NULL,before_checked=0
    WHERE before_clock IS NOT NULL AND EXISTS (SELECT 1 FROM outages o WHERE o.id=outage_ports.outage_id
      AND (outage_ports.before_clock < o.started_at - ? OR outage_ports.before_clock > o.started_at))`).run(BEFORE_WINDOW_SECONDS);
  db.prepare(`UPDATE outages SET before_rx=NULL,before_clock=NULL,before_checked=0
    WHERE before_clock IS NOT NULL AND (before_clock < started_at - ? OR before_clock > started_at)`).run(BEFORE_WINDOW_SECONDS);
  const pendingPorts = db.prepare(`SELECT p.id,p.outage_id,p.rx_itemid,p.history_type,p.threshold,o.started_at
    FROM outage_ports p JOIN outages o ON o.id=p.outage_id
    WHERE p.before_checked=0 ORDER BY o.started_at DESC,p.id LIMIT 10`).all() as {
    id: number; outage_id: number; rx_itemid: string; history_type: number; threshold: number; started_at: number;
  }[];
  for (const row of pendingPorts) {
    try {
      const before = await lastHealthyBefore(row.rx_itemid, row.history_type, row.threshold, row.started_at);
      db.prepare("UPDATE outage_ports SET before_rx=?,before_clock=?,before_checked=2 WHERE id=?").run(
        before?.rx ?? null, before?.clock ?? null, row.id,
      );
      // Keep the original first-port fields in sync for events and integrations created before per-port storage.
      db.prepare("UPDATE outages SET before_rx=?,before_clock=?,before_checked=2 WHERE id=? AND rx_itemid=? AND before_checked=0").run(
        before?.rx ?? null, before?.clock ?? null, row.outage_id, row.rx_itemid,
      );
    } catch {
      // Keep it pending: a temporary Zabbix/history failure can succeed on the next poll.
    }
  }

  const pending = db.prepare(`SELECT id,started_at,rx_itemid,history_type,threshold FROM outages
    WHERE before_checked=0 AND rx_itemid<>'' AND history_type IS NOT NULL AND threshold IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM outage_ports p WHERE p.outage_id=outages.id)
    ORDER BY started_at DESC LIMIT 10`).all() as {
    id: number; started_at: number; rx_itemid: string; history_type: number; threshold: number;
  }[];
  for (const row of pending) {
    try {
      const before = await lastHealthyBefore(row.rx_itemid, row.history_type, row.threshold, row.started_at);
      db.prepare("UPDATE outages SET before_rx=?,before_clock=?,before_checked=2 WHERE id=?").run(
        before?.rx ?? null, before?.clock ?? null, row.id,
      );
    } catch {
      // Keep it pending: a temporary Zabbix/history failure can succeed on the next poll.
    }
  }
}

export async function updateOutages(
  db: Db,
  links: Link[],
  statuses: Record<string, LinkStatus>,
  samples: Record<string, RepairOpticalSample[]>,
) {
  syncOutages(db, links, statuses, samples);
  await syncEventTimes(db, links);
  await fillBeforeSignals(db);
  return readCurrentRepairSignals(readOutages(db));
}

/** Read each recorded optical item directly, without changing its recovery snapshot or link status. */
export async function readCurrentRepairSignals(result: OutagesResult, now = Math.floor(Date.now() / 1000)): Promise<OutagesResult> {
  const ids = [...new Set(result.recovered.flatMap((outage) => (outage.ports.length ? outage.ports.map((port) => port.rxItemId) : [outage.rxItemId ?? ""])).filter((id) => /^\d+$/.test(id)))];
  type Item = { itemid: string; lastvalue: string; lastclock: string; state: string; status: string; hosts?: { host: string }[] };
  const items = new Map<string, Item>();
  try {
    for (let offset = 0; offset < ids.length; offset += 200) {
      const batch = await queryZabbix("item.get", {
        output: ["itemid", "lastvalue", "lastclock", "state", "status"],
        itemids: ids.slice(offset, offset + 200), selectHosts: ["host"],
      }) as Item[];
      for (const item of batch) items.set(item.itemid, item);
    }
  } catch { items.clear(); }
  const current = (itemId: string, host: string, recoveredAt: number | null): OpticalPoint | null => {
    const item = items.get(itemId);
    const rx = Number(item?.lastvalue), clock = Number(item?.lastclock);
    const valid = item && item.lastvalue !== "" && item.state === "0" && item.status === "0"
      && item.hosts?.some((entry) => entry.host === host)
      && Number.isFinite(rx) && rx !== 0 && Number.isFinite(clock) && clock > 0
      && clock >= (recoveredAt ?? now) && clock <= now && now - clock <= 300;
    return valid ? { rx, clock } : null;
  };
  return { ...result, recovered: result.recovered.map((outage) => ({ ...outage,
    current: current(outage.rxItemId ?? "", outage.host, outage.recoveredAt),
    ports: outage.ports.map((port) => ({ ...port, current: current(port.rxItemId, port.host, outage.recoveredAt) })),
  })) };
}
