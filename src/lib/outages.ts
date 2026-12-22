export type OpticalPoint = { rx: number; clock: number };

/** Current optical measurement plus the Zabbix item needed to find the pre-failure history. */
export type RepairOpticalSample = OpticalPoint & {
  threshold: number;
  rxItemId: string;
  historyType: number;
  host: string;
  port: string;
  /** False when the card publishes 0 as "no reading"; the item still provides real pre-failure history. */
  hasReading?: boolean;
};

export type OutagePort = {
  rxItemId: string;
  host: string;
  port: string;
  threshold: number | null;
  before: OpticalPoint | null;
  after: OpticalPoint | null;
  /** Live value for comparison, separate from the stored recovery reading. */
  current?: OpticalPoint | null;
  beforeIsMaximum?: boolean;
};

export type Outage = {
  id: number;
  linkId: number;
  startedAt: number;
  recoveredAt: number | null;
  startExact: boolean;
  recoveryExact: boolean;
  message: string;
  rxItemId?: string;
  current?: OpticalPoint | null;
  beforeIsMaximum?: boolean;
  /** Legacy single-port fields keep events recorded before per-port comparisons readable. */
  before: OpticalPoint | null;
  after: OpticalPoint | null;
  threshold: number | null;
  host: string;
  port: string;
  ports: OutagePort[];
};

export type OutagesResult = {
  /** Public Zabbix frontend address, without credentials. */
  zabbixUrl?: string;
  active: Outage[];
  recovered: Outage[];
  error?: string;
};

export type ZabbixOutageEvent = {
  eventid: string;
  objectid: string;
  clock: string;
  value: string;
  r_eventid: string;
};

export type OutageEventMatch = {
  startedAt: number | null;
  startEventId: string;
  recoveredAt: number | null;
  recoveryEventId: string;
};

/** Pair Zabbix problem/recovery events; never substitute the map's polling time for a real event. */
export function matchOutageEvents(events: ZabbixOutageEvent[], detectedStart: number, detectedRecovery: number | null): OutageEventMatch {
  const result: OutageEventMatch = { startedAt: null, startEventId: "", recoveredAt: null, recoveryEventId: "" };
  const ordered = [...events].sort((a, b) => Number(b.clock) - Number(a.clock));
  if (detectedRecovery === null) {
    const problem = ordered.find((event) => event.value === "1" && event.r_eventid === "0" && Number(event.clock) <= detectedStart + 120);
    if (problem) {
      result.startedAt = Number(problem.clock);
      result.startEventId = problem.eventid;
    }
    return result;
  }
  const recoveries = ordered.filter((event) => event.value === "0" && Number(event.clock) <= detectedRecovery + 120);
  for (const recovery of recoveries) {
    const problem = ordered.find((event) => event.value === "1" && event.objectid === recovery.objectid && event.r_eventid === recovery.eventid && Number(event.clock) <= Number(recovery.clock));
    if (problem) return {
      startedAt: Number(problem.clock), startEventId: problem.eventid,
      recoveredAt: Number(recovery.clock), recoveryEventId: recovery.eventid,
    };
  }
  const recovery = recoveries[0];
  if (recovery) {
    result.recoveredAt = Number(recovery.clock);
    result.recoveryEventId = recovery.eventid;
  }
  return result;
}

/** Positive values mean the received optical power improved after the repair. */
export function repairDelta(before: OpticalPoint | null, after: OpticalPoint | null) {
  return before && after ? after.rx - before.rx : null;
}

/** Highest valid Rx, not an average or the most recent stable reading. Ties prefer the newest clock. */
export function maximumBefore(
  history: { clock: number; value: number }[],
  isLit: (value: number) => boolean | null,
): OpticalPoint | null {
  let maximum: OpticalPoint | null = null;
  for (const entry of history) {
    if (isLit(entry.value) !== true) continue;
    if (!maximum || entry.value > maximum.rx || (entry.value === maximum.rx && entry.clock > maximum.clock)) {
      maximum = { rx: entry.value, clock: entry.clock };
    }
  }
  return maximum;
}
