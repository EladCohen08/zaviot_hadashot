/** Date formatting. Everything shows Israel time, whatever the server's zone. */

const TZ = 'Asia/Jerusalem';

const timeFmt = new Intl.DateTimeFormat('he-IL', {
  timeZone: TZ,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const dayMonthFmt = new Intl.DateTimeFormat('he-IL', { timeZone: TZ, day: 'numeric', month: 'long' });
const fullDateFmt = new Intl.DateTimeFormat('he-IL', {
  timeZone: TZ,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const ymdFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function toDate(v: string | Date | null | undefined): Date | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "20:37" */
export function formatTime(v: string | Date | null | undefined): string {
  const d = toDate(v);
  return d ? timeFmt.format(d) : '';
}

/** "6 במרץ" */
export function formatDayMonth(v: string | Date | null | undefined): string {
  const d = toDate(v);
  return d ? dayMonthFmt.format(d) : '';
}

/** "שבת, 7 במרץ 2026" */
export function formatFullDate(v: string | Date | null | undefined): string {
  const d = toDate(v);
  return d ? fullDateFmt.format(d) : '';
}

/** Calendar day in Israel, "2026-03-07". */
export function israelDay(v: string | Date | null | undefined): string {
  const d = toDate(v);
  return d ? ymdFmt.format(d) : '';
}

/**
 * Time only when it is the same Israel day as `ref`, else "6 במרץ, 20:37".
 * `ref` is the newest data time, not the clock: pages are cached (ISR), so "now" would go stale.
 */
export function formatWhen(
  v: string | Date | null | undefined,
  ref: string | Date | null | undefined,
): string {
  const d = toDate(v);
  if (!d) return '';
  const r = toDate(ref);
  if (r && israelDay(d) === israelDay(r)) return formatTime(d);
  return `${formatDayMonth(d)}, ${formatTime(d)}`;
}

/** "לפני 5 דק׳" style age, for the status page (rendered per request). */
export function formatAge(v: string | Date | null | undefined, now: Date = new Date()): string {
  const d = toDate(v);
  if (!d) return '';
  const min = Math.round((now.getTime() - d.getTime()) / 60000);
  if (min < 1) return 'עכשיו';
  if (min < 60) return `לפני ${min} דק׳`;
  const h = Math.round(min / 60);
  if (h < 48) return `לפני ${h} שע׳`;
  return `לפני ${Math.round(h / 24)} ימים`;
}

export function formatCount(n: number, one: string, many: string): string {
  return n === 1 ? `${one} אחד` : `${n.toLocaleString('he-IL')} ${many}`;
}

const Q = /["״“”„]/;

/**
 * A headline without its own outer quote marks, so wrapping it in ״…״ never doubles them:
 * a pair around the whole title goes, and so does one dangling mark at either end.
 */
export function unquote(s: string): string {
  const t = s.trim();
  const marks = [...t].filter((ch) => Q.test(ch)).length;
  if (t.length > 2 && Q.test(t[0]) && Q.test(t[t.length - 1]) && marks === 2) return t.slice(1, -1).trim();
  if (marks % 2 === 1) {
    if (Q.test(t[t.length - 1])) return t.slice(0, -1).trim();
    if (Q.test(t[0])) return t.slice(1).trim();
  }
  return t;
}
