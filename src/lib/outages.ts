export type OpticalPoint = { rx: number; clock: number };

/** Current optical measurement plus the Zabbix item needed to find the pre-failure history. */
export type RepairOpticalSample = OpticalPoint & {
  threshold: number;
  rxItemId: string;
  historyType: number;
  host: string;
  port: string;
};

export type Outage = {
  id: number;
  linkId: number;
  startedAt: number;
  recoveredAt: number | null;
  message: string;
  before: OpticalPoint | null;
  after: OpticalPoint | null;
  threshold: number | null;
  host: string;
  port: string;
};

export type OutagesResult = {
  active: Outage[];
  recovered: Outage[];
  error?: string;
};

/** Positive values mean the received optical power improved after the repair. */
export function repairDelta(before: OpticalPoint | null, after: OpticalPoint | null) {
  return before && after ? after.rx - before.rx : null;
}
