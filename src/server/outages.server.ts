import type { Db } from "@/server/db.server";
import type { Link } from "@/lib/network.types";
import type { LinkStatus } from "@/lib/link-status";
import type { Outage, OutagesResult, OpticalPoint, RepairOpticalSample } from "@/lib/outages";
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

const outageColumns = `id,link_id,started_at,recovered_at,message,before_rx,before_clock,after_rx,after_clock,threshold,host,port`;
const point = (rx: number | null, clock: number | null): OpticalPoint | null =>
  rx !== null && clock !== null ? { rx, clock } : null;

function mapOutage(row: OutageRow): Outage {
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
  };
}

export function readOutages(db: Db): OutagesResult {
  const active = db.prepare(`SELECT ${outageColumns} FROM outages WHERE recovered_at IS NULL ORDER BY started_at DESC`).all() as OutageRow[];
  const recovered = db.prepare(`SELECT ${outageColumns} FROM outages WHERE recovered_at IS NOT NULL ORDER BY recovered_at DESC LIMIT 20`).all() as OutageRow[];
  return { active: active.map(mapOutage), recovered: recovered.map(mapOutage) };
}

/**
 * Only a confirmed down opens an outage and only a confirmed up closes it.
 * Unknown/degraded states never fabricate a recovery. The link ID, not its endpoint pair, identifies the cable.
 */
export function syncOutages(
  db: Db,
  links: Link[],
  statuses: Record<string, LinkStatus>,
  samples: Record<string, RepairOpticalSample>,
  now = Math.floor(Date.now() / 1000),
) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const openRows = db.prepare("SELECT id,link_id FROM outages WHERE recovered_at IS NULL").all() as { id: number; link_id: number }[];
    const open = new Map(openRows.map((row) => [row.link_id, row.id]));
    for (const link of links) {
      const status = statuses[String(link.id)];
      const sample = samples[String(link.id)];
      const openId = open.get(link.id);
      if (status?.state === "down") {
        if (openId) {
          db.prepare("UPDATE outages SET message=? WHERE id=?").run(status.message, openId);
          if (sample) {
            db.prepare("UPDATE outages SET rx_itemid=?,history_type=?,threshold=?,host=?,port=? WHERE id=?").run(
              sample.rxItemId, sample.historyType, sample.threshold, sample.host, sample.port, openId,
            );
          }
        } else {
          db.prepare(`INSERT INTO outages (
            link_id,started_at,message,rx_itemid,history_type,threshold,host,port
          ) VALUES (?,?,?,?,?,?,?,?)`).run(
            link.id, now, status.message, sample?.rxItemId ?? "", sample?.historyType ?? null,
            sample?.threshold ?? null, sample?.host ?? "", sample?.port ?? "",
          );
        }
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
          open.delete(link.id);
        } else if (sample) {
          // A temporarily missing current reading can be filled on a later poll, without reopening the event.
          db.prepare(`UPDATE outages SET after_rx=?,after_clock=? WHERE id=(
            SELECT id FROM outages WHERE link_id=? AND recovered_at IS NOT NULL AND after_rx IS NULL
            ORDER BY recovered_at DESC LIMIT 1
          )`).run(sample.rx, sample.clock, link.id);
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
export async function fillBeforeSignals(db: Db) {
  const pending = db.prepare(`SELECT id,started_at,rx_itemid,history_type,threshold FROM outages
    WHERE before_checked=0 AND rx_itemid<>'' AND history_type IS NOT NULL AND threshold IS NOT NULL
    ORDER BY started_at DESC LIMIT 10`).all() as {
    id: number; started_at: number; rx_itemid: string; history_type: number; threshold: number;
  }[];
  for (const row of pending) {
    try {
      const history = await queryZabbix("history.get", {
        output: "extend",
        history: row.history_type,
        itemids: [row.rx_itemid],
        time_from: Math.max(0, row.started_at - 7 * 86400),
        time_till: row.started_at,
        sortfield: "clock",
        sortorder: "DESC",
        limit: 1000,
      }) as { clock: string; value: string }[];
      const healthy = history.find((entry) => Number.isFinite(Number(entry.value)) && Number(entry.value) > row.threshold);
      db.prepare("UPDATE outages SET before_rx=?,before_clock=?,before_checked=1 WHERE id=?").run(
        healthy ? Number(healthy.value) : null, healthy ? Number(healthy.clock) : null, row.id,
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
  samples: Record<string, RepairOpticalSample>,
) {
  syncOutages(db, links, statuses, samples);
  await fillBeforeSignals(db);
  return readOutages(db);
}
