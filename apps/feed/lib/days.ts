/**
 * Calendar days in Israel time, for the archive. Pure (no I/O): unit-tested in lib/days.test.ts.
 * A day is "YYYY-MM-DD"; a story belongs to the Israel day it was first reported.
 */

const TZ = 'Asia/Jerusalem';

const partsFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

const monthFmt = new Intl.DateTimeFormat('he-IL', { timeZone: 'UTC', month: 'long', year: 'numeric' });
const weekdayFmt = new Intl.DateTimeFormat('he-IL', { timeZone: 'UTC', weekday: 'long' });
const dayLongFmt = new Intl.DateTimeFormat('he-IL', {
  timeZone: 'UTC',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const dayShortFmt = new Intl.DateTimeFormat('he-IL', { timeZone: 'UTC', day: 'numeric', month: 'long' });

export function isYmd(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function utcNoon(ymd: string): Date {
  return new Date(`${ymd}T12:00:00Z`);
}

/** Minutes Israel is ahead of UTC at instant `t`. */
function offsetMinutes(t: Date): number {
  const p = Object.fromEntries(partsFmt.formatToParts(t).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUtc - Math.floor(t.getTime() / 1000) * 1000) / 60000);
}

/** The UTC instant of Israel midnight at the start of `ymd`. */
export function israelMidnight(ymd: string): Date {
  const naive = Date.parse(`${ymd}T00:00:00Z`);
  let t = naive - offsetMinutes(new Date(naive)) * 60000;
  t = naive - offsetMinutes(new Date(t)) * 60000;
  return new Date(t);
}

/** [start, end) of the Israel day, as UTC instants. */
export function dayRange(ymd: string): { start: Date; end: Date } {
  return { start: israelMidnight(ymd), end: israelMidnight(addDays(ymd, 1)) };
}

export function addDays(ymd: string, n: number): string {
  const d = utcNoon(ymd);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** "יום חמישי, 3 בדצמבר 2026" */
export function formatDayLong(ymd: string): string {
  return dayLongFmt.format(utcNoon(ymd));
}

/** "3 בדצמבר" */
export function formatDayShort(ymd: string): string {
  return dayShortFmt.format(utcNoon(ymd));
}

/** "יום חמישי" */
export function formatWeekday(ymd: string): string {
  return weekdayFmt.format(utcNoon(ymd));
}

/** "דצמבר 2026" for "2026-12". */
export function formatMonth(ym: string): string {
  return monthFmt.format(new Date(`${ym}-15T12:00:00Z`));
}

/**
 * The weeks of a month, Sunday first (the Israeli week), as rows of 7 cells; null pads the edges.
 * With dir="rtl" the first cell renders on the right, as in a Hebrew calendar.
 */
export function monthWeeks(ym: string): (string | null)[][] {
  const first = `${ym}-01`;
  const lead = utcNoon(first).getUTCDay();
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let d = first; d.startsWith(ym); d = addDays(d, 1)) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** Months ("YYYY-MM") from the newest day back to the oldest, newest first. */
export function monthsBetween(oldest: string, newest: string): string[] {
  const out: string[] = [];
  let y = +newest.slice(0, 4);
  let m = +newest.slice(5, 7);
  const stop = oldest.slice(0, 7);
  for (;;) {
    const ym = `${y}-${String(m).padStart(2, '0')}`;
    out.push(ym);
    if (ym <= stop || out.length > 240) break;
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return out;
}

export const WEEKDAY_INITIALS = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'];
