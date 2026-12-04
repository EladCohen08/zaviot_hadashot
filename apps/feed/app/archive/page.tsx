import type { Metadata } from 'next';
import Link from 'next/link';
import { MonthCalendar } from '@/components/archive/Calendar';
import { formatDayShort, formatWeekday, monthsBetween } from '@/lib/days';
import { getArchiveDays } from '@/lib/queries';

export const revalidate = 900;
export const metadata: Metadata = {
  title: 'ארכיון',
  description: 'כל יום חדשות בישראל, מכל הזוויות: הסיפורים הגדולים של כל יום, מי סיקר אותם ומה צד אחד פספס.',
  alternates: { canonical: '/archive' },
};

export default async function ArchivePage() {
  const days = await getArchiveDays();
  if (days.length === 0) {
    return (
      <div className="wrap empty">
        <h1 className="h-l">הארכיון עוד ריק</h1>
        <p>אחרי האיסוף הראשון, כל יום יקבל כאן מהדורה משלו.</p>
      </div>
    );
  }
  const byDay = new Map(days.map((d) => [d.day, d]));
  const max = Math.max(...days.map((d) => d.storyCount));
  const months = monthsBetween(days[days.length - 1].day, days[0].day);
  const total = days.reduce((n, d) => n + d.storyCount, 0);

  return (
    <div className="wrap">
      <header className="page-head">
        <div className="kicker">
          <b>ארכיון</b>
          <span className="num">
            {' '}
            · {days.length} ימים · {total.toLocaleString('he-IL')} סיפורים
          </span>
        </div>
        <h1 className="h-xl">כל יום, מכל הזוויות</h1>
        <p className="lede">
          בחרו יום וקבלו את המהדורה שלו: הסיפורים שהכי הרבה כלי תקשורת סיקרו, איך כל צד של המפה ניסח אותם, ומה
          צד אחד בחר לא לראות.
        </p>
      </header>
      <div className="arch">
        <aside className="arch-cal" aria-label="לוח שנה">
          {months.map((ym) => (
            <MonthCalendar key={ym} ym={ym} byDay={byDay} max={max} />
          ))}
          <p className="cal-key small muted">
            <span className="cal-d" data-level="1" aria-hidden="true" />
            <span className="cal-d" data-level="2" aria-hidden="true" />
            <span className="cal-d" data-level="3" aria-hidden="true" />
            <span className="cal-d" data-level="4" aria-hidden="true" />
            כהה יותר = יותר סיפורים
          </p>
        </aside>
        <div>
          <h2 className="sec-title">
            לפי יום <span>הסיפור הרחב ביותר של כל יום</span>
          </h2>
          <ol className="days">
            {days.map((d) => (
              <li key={d.day}>
                <Link href={`/archive/${d.day}`} className="day-row">
                  <span className="day-d">
                    <b>{formatDayShort(d.day)}</b>
                    <span>{formatWeekday(d.day)}</span>
                  </span>
                  <span className="day-t">
                    <span className="h-s hl-link">{d.top.title}</span>
                    <span className="small muted num">
                      {d.storyCount} סיפורים
                      {d.blindspotCount > 0 ? (
                        <>
                          {' · '}
                          <span className="blind">
                            {d.blindspotCount === 1
                              ? 'נקודה עיוורת אחת'
                              : `${d.blindspotCount} נקודות עיוורות`}
                          </span>
                        </>
                      ) : null}
                      {' · '}הגדול: {d.top.sourceCount} מקורות
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}
