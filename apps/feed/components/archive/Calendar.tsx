import Link from 'next/link';
import { formatDayLong, formatMonth, monthWeeks, WEEKDAY_INITIALS } from '@/lib/days';
import type { ArchiveDay } from '@/lib/types';

/** 0-4: how busy a day was, relative to the busiest day shown. */
export function dayLevel(count: number, max: number): number {
  if (count <= 0 || max <= 0) return 0;
  return Math.min(4, Math.max(1, Math.ceil((count / max) * 4)));
}

/** One month, Sunday first; days with stories link to their edition, tinted by volume. */
export function MonthCalendar({
  ym,
  byDay,
  max,
  current,
}: {
  ym: string;
  byDay: Map<string, ArchiveDay>;
  max: number;
  current?: string;
}) {
  const weeks = monthWeeks(ym);
  const lead = weeks[0].indexOf(weeks[0].find(Boolean) ?? null);
  const days = weeks.flat().filter((d): d is string => d !== null);
  return (
    <section className="cal" aria-label={formatMonth(ym)}>
      <h3 className="cal-m">{formatMonth(ym)}</h3>
      <div className="cal-g">
        {WEEKDAY_INITIALS.map((w) => (
          <span key={w} className="cal-w" aria-hidden="true">
            {w}
          </span>
        ))}
        {days.map((d, i) => {
          // The first day starts in its weekday's column; the grid flows from there.
          const style = i === 0 ? { gridColumnStart: lead + 1 } : undefined;
          const info = byDay.get(d);
          const n = +d.slice(8);
          if (!info) {
            return (
              <span key={d} className="cal-d none num" style={style}>
                {n}
              </span>
            );
          }
          return (
            <Link
              key={d}
              href={`/archive/${d}`}
              className="cal-d num"
              style={style}
              data-level={dayLevel(info.storyCount, max)}
              aria-current={d === current ? 'date' : undefined}
              aria-label={`${formatDayLong(d)}: ${info.storyCount} סיפורים`}
              title={`${info.storyCount} סיפורים`}
            >
              {n}
            </Link>
          );
        })}
      </div>
    </section>
  );
}
