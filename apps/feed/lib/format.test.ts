import { describe, expect, it } from 'vitest';
import { formatAge, formatTime, formatWhen, israelDay, unquote } from './format';

describe('Israel time', () => {
  it('formats in Asia/Jerusalem regardless of the server zone', () => {
    // 18:37 UTC on 6 Mar 2026 = 20:37 in Israel (UTC+2, before DST)
    expect(formatTime('2026-03-06T18:37:00Z')).toBe('20:37');
  });
  it('rolls the calendar day at Israel midnight, not UTC midnight', () => {
    expect(israelDay('2026-03-06T22:30:00Z')).toBe('2026-03-07');
  });
  it('shows only the time on the same day and adds the date otherwise', () => {
    expect(formatWhen('2026-03-07T05:00:00Z', '2026-03-07T09:00:00Z')).toBe('07:00');
    expect(formatWhen('2026-03-06T18:37:00Z', '2026-03-07T09:00:00Z')).toMatch(/6 במרץ, 20:37/);
  });
  it('handles missing values', () => {
    expect(formatTime(null)).toBe('');
    expect(formatWhen(undefined, null)).toBe('');
  });
  it('ages', () => {
    const now = new Date('2026-03-07T10:00:00Z');
    expect(formatAge('2026-03-07T09:55:00Z', now)).toBe('לפני 5 דק׳');
    expect(formatAge('2026-03-07T07:00:00Z', now)).toBe('לפני 3 שע׳');
  });
});

describe('unquote', () => {
  it('drops a pair around the whole title and a dangling end mark', () => {
    expect(unquote('"חיבוק גדול"')).toBe('חיבוק גדול');
    expect(unquote('חיבוק גדול"')).toBe('חיבוק גדול');
    expect(unquote('״חיבוק גדול')).toBe('חיבוק גדול');
  });
  it('keeps quotes that belong inside the title', () => {
    expect(unquote('"אנחנו מוכנים", אמר השר')).toBe('"אנחנו מוכנים", אמר השר');
    expect(unquote('צה״ל תקף')).toBe('צה״ל תקף');
  });
});
