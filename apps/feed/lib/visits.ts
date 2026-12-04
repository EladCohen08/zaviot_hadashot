/**
 * "New since your last visit": the visit clock, kept in localStorage. Pure: unit-tested in lib/visits.test.ts.
 * A visit ends after 30 minutes away; `prev` is when the reader's previous visit was last active.
 */
export interface VisitClock {
  /** Last time the reader was on the site. */
  last: number;
  /** End of the previous visit; 0 on the first visit. */
  prev: number;
}

export const VISIT_GAP_MS = 30 * 60_000;

export function nextClock(saved: VisitClock | null, now: number): VisitClock {
  if (!saved) return { last: now, prev: 0 };
  if (now - saved.last > VISIT_GAP_MS) return { last: now, prev: saved.last };
  return { last: now, prev: saved.prev };
}

/** Stories first reported after the previous visit, that the reader hasn't opened. */
export function isNew(at: string | undefined, clock: VisitClock, read: boolean): boolean {
  if (!at || clock.prev === 0 || read) return false;
  const t = Date.parse(at);
  return Number.isFinite(t) && t > clock.prev;
}
