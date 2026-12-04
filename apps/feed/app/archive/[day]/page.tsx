import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { MonthCalendar } from '@/components/archive/Calendar';
import { BlindspotCard } from '@/components/story/BlindspotCard';
import { LeadStory } from '@/components/story/LeadStory';
import { StoryList } from '@/components/story/StoryRow';
import { formatDayLong, formatDayShort, isYmd } from '@/lib/days';
import { getArchiveDays, getDayStories } from '@/lib/queries';

// Past days barely change; today's edition refreshes with every pipeline run (revalidatePath on '/').
export const revalidate = 3600;

type Params = { params: Promise<{ day: string }> };

export function generateStaticParams() {
  return [];
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { day } = await params;
  if (!isYmd(day)) return { title: 'יום לא נמצא' };
  const title = `החדשות של ${formatDayLong(day)}`;
  return {
    title,
    description: `הסיפורים של ${formatDayShort(day)} מכל כלי התקשורת בישראל: מי סיקר, איך כל צד ניסח, ומה צד אחד פספס.`,
    alternates: { canonical: `/archive/${day}` },
  };
}

export default async function DayPage({ params }: Params) {
  const { day } = await params;
  if (!isYmd(day)) notFound();
  const [days, stories] = await Promise.all([getArchiveDays(), getDayStories(day)]);
  if (stories.length === 0) notFound();

  // days is newest first: the older neighbour sits after this day, the newer one before it.
  const at = days.findIndex((d) => d.day === day);
  const older = at >= 0 ? days[at + 1] : undefined;
  const newer = at > 0 ? days[at - 1] : undefined;
  const byDay = new Map(days.map((d) => [d.day, d]));
  const max = Math.max(1, ...days.map((d) => d.storyCount));
  const [lead, ...rest] = stories;
  const blindTotal = stories.filter((s) => s.blindspot).length;
  const blindspots = stories.filter((s) => s.blindspot).slice(0, 4);
  const outlets = new Set(stories.flatMap((s) => s.outlets.map((o) => o.id))).size;

  return (
    <div className="wrap">
      <nav className="crumb" aria-label="מיקום">
        <Link href="/archive">ארכיון</Link>
        <span aria-hidden="true">›</span>
        <span>{formatDayShort(day)}</span>
      </nav>
      <header className="day-head">
        <div>
          <div className="kicker">
            <b>המהדורה של</b>
          </div>
          <h1 className="h-xl">{formatDayLong(day)}</h1>
          <p className="facts num">
            <span>
              <b>{stories.length}</b> סיפורים
            </span>
            <span>
              <b>{outlets}</b> מקורות
            </span>
            {blindspots.length > 0 ? (
              <span>
                {blindTotal === 1 ? (
                  <>
                    נקודה עיוורת <b>אחת</b>
                  </>
                ) : (
                  <>
                    <b>{blindTotal}</b> נקודות עיוורות
                  </>
                )}
              </span>
            ) : null}
          </p>
        </div>
        <nav className="day-nav" aria-label="ימים">
          {older ? (
            <Link href={`/archive/${older.day}`} className="btn ghost" rel="prev">
              → {formatDayShort(older.day)}
            </Link>
          ) : (
            <span />
          )}
          {newer ? (
            <Link href={`/archive/${newer.day}`} className="btn ghost" rel="next">
              {formatDayShort(newer.day)} ←
            </Link>
          ) : null}
        </nav>
      </header>
      <div className="grid">
        <div>
          <LeadStory story={lead} day={day} />
          {rest.length > 0 ? (
            <>
              <h2 className="sec-title day-more">
                עוד באותו יום <span>לפי מספר המקורות</span>
              </h2>
              <StoryList stories={rest} day={lead.updatedAt} />
            </>
          ) : null}
        </div>
        <aside className="side" aria-label="עוד">
          {blindspots.length > 0 ? (
            <section>
              <div className="sec-title">
                נקודות עיוורות ביום הזה <Link href="/blindspot">מה זה ←</Link>
              </div>
              <div className="stack">
                {blindspots.map((s) => (
                  <BlindspotCard key={s.id} story={s} />
                ))}
              </div>
            </section>
          ) : null}
          <section>
            <div className="sec-title">
              ימים אחרים <Link href="/archive">כל הארכיון ←</Link>
            </div>
            <MonthCalendar ym={day.slice(0, 7)} byDay={byDay} max={max} current={day} />
          </section>
        </aside>
      </div>
    </div>
  );
}
