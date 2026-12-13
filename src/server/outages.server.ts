import type { Db } from "@/server/db.server";
import type { Link } from "@/lib/network.types";
import type { LinkStatus } from "@/lib/link-status";
import type { Outage, OutagePort, OutagesResult, OpticalPoint, RepairOpticalSample } from "@/lib/outages";
import { queryZabbix } from "@/server/zabbix.server";

type OutageRow = {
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
};

type OutagePortRow = {
  outage_id: number;
  rx_itemid: string;
  host: string;
  port: string;
  threshold: number | null;
  before_rx: number | null;
  before_clock: number | null;
  after_rx: number | null;
  after_clock: number | null;
};

const outageColumns = `id,link_id,started_at,recovered_at,message,before_rx,before_clock,after_rx,after_clock,threshold,host,port`;
const point = (rx: number | null, clock: number | null): OpticalPoint | null =>
  rx !== null && clock !== null ? { rx, clock } : null;

function mapPort(row: OutagePortRow): OutagePort {
  return {
    rxItemId: row.rx_itemid,
    host: row.host,
    port: row.port,
    threshold: row.threshold,
    before: point(row.before_rx, row.before_clock),
    after: point(row.after_rx, row.after_clock),
  };
}

function mapOutage(row: OutageRow, ports: OutagePort[]): Outage {
  return {
    id: row.id,
    linkId: row.link_id,
    startedAt: row.started_at,
    recoveredAt: row.recovered_at,
    message: row.message,
    before: point(row.before_rx, row.before_clock),
    after: point(row.after_rx, row.after_clock),
    threshold: row.threshold,
    host: row.host,
    port: row.port,
    ports,
  };
}

export function readOutages(db: Db): OutagesResult {
  const active = db.prepare(`SELECT ${outageColumns} FROM outages WHERE recovered_at IS NULL ORDER BY started_at DESC`).all() as OutageRow[];
  const recovered = db.prepare(`SELECT ${outageColumns} FROM outages WHERE recovered_at IS NOT NULL ORDER BY recovered_at DESC LIMIT 20`).all() as OutageRow[];
  const rows = [...active, ...recovered];
  const portRows = (rows.length ? db.prepare(`SELECT outage_id,rx_itemid,host,port,threshold,before_rx,before_clock,after_rx,after_clock
    FROM outage_ports WHERE outage_id IN (${rows.map(() => "?").join(",")}) ORDER BY host,port`).all(...rows.map((row) => row.id)) : []) as OutagePortRow[];
  const ports = new Map<number, OutagePort[]>();
  for (const row of portRows) {
    const list = ports.get(row.outage_id) ?? [];
    list.push(mapPort(row));
    ports.set(row.outage_id, list);
  }
  return {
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
    if (recovered) statement.run(outageId, sample.rxItemId, sample.historyType, sample.threshold, sample.host, sample.port, sample.rx, sample.clock);
    else statement.run(outageId, sample.rxItemId, sample.historyType, sample.threshold, sample.host, sample.port);
  }
}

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
    const openRows = db.prepare("SELECT id,link_id FROM outages WHERE recovered_at IS NULL").all() as { id: number; link_id: number }[];
    const open = new Map(openRows.map((row) => [row.link_id, row.id]));
    for (const link of links) {
      const status = statuses[String(link.id)];
      const linkSamples = samples[String(link.id)] ?? [];
      const sample = linkSamples[0];
      const openId = open.get(link.id);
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
            link_id,started_at,message,rx_itemid,history_type,threshold,host,port
          ) VALUES (?,?,?,?,?,?,?,?)`).run(
            link.id, now, status.message, sample?.rxItemId ?? "", sample?.historyType ?? null,
            sample?.threshold ?? null, sample?.host ?? "", sample?.port ?? "",
          );
          outageId = Number(inserted.lastInsertRowid);
        }
        if (outageId !== undefined) savePortSamples(db, outageId, linkSamples, false);
      } else if (status?.state === "up") {
        if (openId) {
          db.prepare(`UPDATE outages SET recovered_at=?,after_rx=?,after_clock=?,
            rx_itemid=CASE WHEN ?<>'' THEN ? ELSE rx_itemid END,
            history_type=COALESCE(?,history_type),threshold=COALESCE(?,threshold),
            host=CASE WHEN ?<>'' THEN ? ELSE host END,port=CASE WHEN ?<>'' THEN ? ELSE port END
            WHERE id=?`).run(
            now, sample?.rx ?? null, sample?.clock ?? null,
            sample?.rxItemId ?? "", sample?.rxItemId ?? "", sample?.historyType ?? null,
            sample?.threshold ?? null, sample?.host ?? "", sample?.host ?? "",
            sample?.port ?? "", sample?.port ?? "", openId,
          );
          savePortSamples(db, openId, linkSamples, true);
          open.delete(link.id);
        } else if (sample) {
          // A temporarily missing current reading can be filled on a later poll, without reopening the event.
          db.prepare(`UPDATE outages SET after_rx=?,after_clock=? WHERE id=(
            SELECT id FROM outages WHERE link_id=? AND recovered_at IS NOT NULL AND after_rx IS NULL
            ORDER BY recovered_at DESC LIMIT 1
          )`).run(sample.rx, sample.clock, link.id);
          const latest = db.prepare(`SELECT id FROM outages WHERE link_id=? AND recovered_at IS NOT NULL
            ORDER BY recovered_at DESC LIMIT 1`).get(link.id) as { id: number } | undefined;
          if (latest) savePortSamples(db, latest.id, linkSamples, true);
        }
      }
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** Last healthy Rx before detection; failed/-40 readings are never presented as the pre-repair reference. */
async function lastHealthyBefore(rxItemId: string, historyType: number, threshold: number, startedAt: number) {
  const history = await queryZabbix("history.get", {
    output: "extend",
    history: historyType,
    itemids: [rxItemId],
    time_from: Math.max(0, startedAt - 7 * 86400),
    time_till: startedAt,
    sortfield: "clock",
    sortorder: "DESC",
    limit: 1000,
  }) as { clock: string; value: string }[];
  const healthy = history.find((entry) => Number.isFinite(Number(entry.value)) && Number(entry.value) > threshold);
  return healthy ? { rx: Number(healthy.value), clock: Number(healthy.clock) } : null;
}

export async function fillBeforeSignals(db: Db) {
  const pendingPorts = db.prepare(`SELECT p.id,p.outage_id,p.rx_itemid,p.history_type,p.threshold,o.started_at
    FROM outage_ports p JOIN outages o ON o.id=p.outage_id
    WHERE p.before_checked=0 ORDER BY o.started_at DESC,p.id LIMIT 10`).all() as {
    id: number; outage_id: number; rx_itemid: string; history_type: number; threshold: number; started_at: number;
  }[];
  for (const row of pendingPorts) {
    try {
      const before = await lastHealthyBefore(row.rx_itemid, row.history_type, row.threshold, row.started_at);
      db.prepare("UPDATE outage_ports SET before_rx=?,before_clock=?,before_checked=1 WHERE id=?").run(
        before?.rx ?? null, before?.clock ?? null, row.id,
      );
      // Keep the original first-port fields in sync for events and integrations created before per-port storage.
      db.prepare("UPDATE outages SET before_rx=?,before_clock=?,before_checked=1 WHERE id=? AND rx_itemid=? AND before_checked=0").run(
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
      db.prepare("UPDATE outages SET before_rx=?,before_clock=?,before_checked=1 WHERE id=?").run(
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
  await fillBeforeSignals(db);
  return readOutages(db);
}
