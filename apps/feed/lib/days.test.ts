import { describe, expect, it } from 'vitest';
import {
  addDays,
  dayRange,
  formatDayLong,
  formatMonth,
  israelMidnight,
  isYmd,
  monthsBetween,
  monthWeeks,
} from './days';

describe('archive days', () => {
  it('validates calendar dates', () => {
    expect(isYmd('2026-12-03')).toBe(true);
    expect(isYmd('2026-02-30')).toBe(false);
    expect(isYmd('2026-12-3')).toBe(false);
    expect(isYmd('../etc')).toBe(false);
  });
  it('starts the day at Israel midnight, winter (UTC+2) and summer (UTC+3)', () => {
    expect(israelMidnight('2026-12-03').toISOString()).toBe('2026-12-02T22:00:00.000Z');
    expect(israelMidnight('2026-07-01').toISOString()).toBe('2026-06-30T21:00:00.000Z');
  });
  it('spans 23 hours on the day clocks go forward', () => {
    // Israel DST 2026 starts Friday 27 March at 02:00.
    const { start, end } = dayRange('2026-03-27');
    expect((end.getTime() - start.getTime()) / 3600_000).toBe(23);
  });
  it('adds days across months and years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
  it('lays a month out Sunday first', () => {
    const weeks = monthWeeks('2026-12'); // 1 Dec 2026 is a Tuesday
    expect(weeks[0]).toEqual([
      null,
      null,
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
    ]);
    expect(weeks.flat().filter(Boolean)).toHaveLength(31);
    expect(weeks.every((w) => w.length === 7)).toBe(true);
  });
  it('lists months newest first', () => {
    expect(monthsBetween('2026-10-20', '2026-12-03')).toEqual(['2026-12', '2026-11', '2026-10']);
    expect(monthsBetween('2026-12-01', '2026-12-03')).toEqual(['2026-12']);
  });
  it('names days and months in Hebrew', () => {
    expect(formatDayLong('2026-12-03')).toMatch(/חמישי.*3 בדצמבר 2026/);
    expect(formatMonth('2026-12')).toMatch(/דצמבר 2026/);
  });
});
