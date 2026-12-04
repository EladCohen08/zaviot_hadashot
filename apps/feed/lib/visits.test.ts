import { describe, expect, it } from 'vitest';
import { isNew, nextClock, VISIT_GAP_MS } from './visits';

describe('visit clock', () => {
  it('marks nothing new on a first visit', () => {
    const c = nextClock(null, 1000);
    expect(c).toEqual({ last: 1000, prev: 0 });
    expect(isNew(new Date(2000).toISOString(), c, false)).toBe(false);
  });
  it('starts a new visit after 30 minutes away and remembers the old one', () => {
    const c = nextClock({ last: 0, prev: 0 }, VISIT_GAP_MS + 1);
    expect(c.prev).toBe(0);
    const later = nextClock({ last: 5_000, prev: 0 }, 5_000 + VISIT_GAP_MS + 1);
    expect(later.prev).toBe(5_000);
  });
  it('keeps the same previous visit while browsing', () => {
    expect(nextClock({ last: 10_000, prev: 1_000 }, 10_000 + 60_000)).toEqual({ last: 70_000, prev: 1_000 });
  });
  it('calls a story new only if it came after the previous visit and is unread', () => {
    const c = { last: 0, prev: Date.parse('2026-12-04T08:00:00Z') };
    expect(isNew('2026-12-04T09:00:00Z', c, false)).toBe(true);
    expect(isNew('2026-12-04T07:00:00Z', c, false)).toBe(false);
    expect(isNew('2026-12-04T09:00:00Z', c, true)).toBe(false);
  });
});
