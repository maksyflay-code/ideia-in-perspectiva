import type { Db } from "./db.server";
import { planZabbixChannels, UNRESOLVED_CHANNELS } from "@/lib/channel-catalog";

/** Registers the reviewed channel ends with a suggested path, always unconfirmed; all or nothing. */
export function importZabbixChannels(d: Db) {
  d.exec("BEGIN IMMEDIATE");
  try {
    const pops = d.prepare("SELECT id, name FROM pops").all() as { id: number; name: string }[];
    const links = d.prepare("SELECT id, from_pop, to_pop FROM links ORDER BY id").all() as { id: number; from_pop: number; to_pop: number }[];
    const names = (d.prepare("SELECT name FROM channels").all() as { name: string }[]).map((c) => c.name);
    const plan = planZabbixChannels(pops, links, names);
    const insert = d.prepare("INSERT INTO channels (name, primary_path, secondary_path, confirmed, notes) VALUES (?,?,?,0,?)");
    for (const c of plan.planned) insert.run(c.name, JSON.stringify(c.primary_path), JSON.stringify(c.secondary_path), c.notes);
    d.exec("COMMIT");
    return { created: plan.planned.map((c) => c.name), existing: plan.existing.length, skipped: plan.skipped, unresolved: UNRESOLVED_CHANNELS };
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
}

export function confirmChannel(d: Db, id: number) {
  const changed = Number(d.prepare("UPDATE channels SET confirmed=1 WHERE id=?").run(id).changes);
  if (!changed) throw new Error("Canal não encontrado");
  return { ok: true };
}
