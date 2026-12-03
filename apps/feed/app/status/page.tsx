import { formatAge, formatDayMonth, formatTime, formatWhen } from '@/lib/format';
import { getPipelineStatus } from '@/lib/queries';
import { formatDuration, summarizeRun } from '@/lib/run-summary';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'סטטוס', robots: { index: false } };

const STATUS: Record<string, { label: string; cls: string }> = {
  OK: { label: 'תקין', cls: 'ok' },
  PARTIAL: { label: 'חלקי', cls: '' },
  RUNNING: { label: 'רץ עכשיו', cls: '' },
  FAILED: { label: 'נכשל', cls: 'bad' },
};

const nf = (n: number) => n.toLocaleString('he-IL');
const show = (n: number | null) => (n === null ? '—' : nf(n));

function feedLabel(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname.replace(/^www\./, '')}${u.pathname === '/' ? '' : u.pathname}${u.search}`;
  } catch {
    return url;
  }
}

export default async function StatusPage() {
  const now = new Date();
  const { runs, lastOk, stats, articlesLast24h, feeds } = await getPipelineStatus(now);
  // A run writes its row (status RUNNING, no counts) when it starts: summarise the newest finished one instead.
  const running = runs[0]?.status === 'RUNNING' ? runs[0] : null;
  const last = runs.find((r) => r.status !== 'RUNNING') ?? null;
  const fresh = lastOk ? now.getTime() - Date.parse(lastOk.finishedAt ?? lastOk.startedAt) < 3600_000 : false;
  const st = last ? (STATUS[last.status] ?? { label: last.status, cls: '' }) : null;
  const sum = last ? summarizeRun(last.counts) : null;
  const feedsOk = feeds.total - feeds.failing.length;
  const earlier = runs.filter((r) => r !== last && r !== running);
  const raw = last ? Object.entries(last.counts).sort(([a], [b]) => a.localeCompare(b)) : [];

  return (
    <div className="wrap">
      <header className="page-head">
        <div className="kicker">
          <span className={`status-dot ${fresh ? 'ok' : 'bad'}`} />
          <b>{fresh ? 'הנתונים עדכניים' : 'הנתונים לא עודכנו בשעה האחרונה'}</b>
        </div>
        <h1 className="h-xl">סטטוס</h1>
        <p className="lede">
          צינור האיסוף רץ כל רבע שעה: אוסף כתבות מכלי התקשורת, מקבץ אותן לסיפורים וכותב סיכומים. באתר עכשיו{' '}
          {nf(stats.storyCount)} סיפורים מ־{nf(stats.sourceCount)} מקורות, ו־{nf(articlesLast24h)} כתבות נוספו
          ב־24 השעות האחרונות.
        </p>
      </header>

      <section className="block">
        <h2 className="sec-title">
          הריצה האחרונה <span>שעון ישראל</span>
        </h2>
        {!last || !sum || !st ? (
          <p className="empty-note">
            {running ? 'הריצה הראשונה של צינור האיסוף רצה עכשיו.' : 'עוד לא נרשמה אף ריצה של צינור האיסוף.'}
          </p>
        ) : (
          <>
            <p className="run-line">
              <span className={`status-dot ${st.cls}`} />
              <b>{st.label}</b> ·{' '}
              <span className="nowrap">
                התחילה {formatWhen(last.startedAt, now)} ({formatAge(last.startedAt, now)})
              </span>{' '}
              · <span className="nowrap">נמשכה {formatDuration(last.durationSec)}</span>
            </p>
            {last.error ? <p className="run-error">{last.error}</p> : null}
            {running ? (
              <p className="run-note">
                <span className="status-dot" />
                ריצה חדשה רצה עכשיו (התחילה {formatTime(running.startedAt)}).
              </p>
            ) : null}
            <div className="stat-grid">
              <div className="stat">
                <div className="v num">{show(sum.articlesAdded)}</div>
                <div className="k">כתבות חדשות נוספו</div>
              </div>
              <div className="stat">
                <div className="v num">{show(sum.storiesCreated)}</div>
                <div className="k">סיפורים חדשים</div>
              </div>
              <div className="stat">
                <div className="v num">{show(sum.storiesUpdated)}</div>
                <div className="k">סיפורים שהתעדכנו</div>
              </div>
              <div className="stat">
                <div className="v num">{show(sum.summariesWritten)}</div>
                <div className="k">סיכומים נכתבו</div>
              </div>
            </div>
            {sum.summariesSkippedNoKey > 0 ? (
              <p className="run-note">
                הסיכומים כבויים: לא הוגדר מפתח Gemini, ו־{nf(sum.summariesSkippedNoKey)} סיפורים ממתינים
                לסיכום.
              </p>
            ) : null}
          </>
        )}
      </section>

      <section className="block">
        <h2 className="sec-title">
          ערוצי איסוף{' '}
          <span>
            {nf(feedsOk)} מתוך {nf(feeds.total)} עובדים
          </span>
        </h2>
        {feeds.failing.length === 0 ? (
          <p className="run-note">
            <span className="status-dot ok" />
            כל הערוצים עבדו בריצה האחרונה.
          </p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>מקור</th>
                <th className="hide-m">ערוץ</th>
                <th>שגיאה</th>
                <th className="n">עבד לאחרונה</th>
              </tr>
            </thead>
            <tbody>
              {feeds.failing.map((f) => (
                <tr key={f.url}>
                  <td className="name">
                    <span className="status-dot bad" />
                    {f.outlet}
                  </td>
                  <td className="hide-m">
                    <bdi className="feed-url">{feedLabel(f.url)}</bdi>
                  </td>
                  <td className="small">
                    <bdi>{f.error ?? 'שגיאה'}</bdi>
                    <span className="muted"> · {nf(f.failures)} ריצות ברצף</span>
                  </td>
                  <td className="n nowrap small muted">
                    {f.lastOkAt ? formatAge(f.lastOkAt, now) : 'אף פעם'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {earlier.length > 0 ? (
        <section className="block">
          <h2 className="sec-title">
            ריצות קודמות <span>שעון ישראל</span>
          </h2>
          <table className="table">
            <thead>
              <tr>
                <th>התחלה</th>
                <th>מצב</th>
                <th className="n">משך</th>
                <th className="n">כתבות</th>
                <th className="n hide-m">סיפורים חדשים</th>
              </tr>
            </thead>
            <tbody>
              {earlier.map((r) => {
                const s = STATUS[r.status] ?? { label: r.status, cls: '' };
                const rs = summarizeRun(r.counts);
                return (
                  <tr key={r.id}>
                    <td className="num nowrap">
                      {formatDayMonth(r.startedAt)} · {formatTime(r.startedAt)}
                    </td>
                    <td>
                      <span className={`status-dot ${s.cls}`} />
                      {s.label}
                      {r.error ? <div className="small muted">{r.error}</div> : null}
                    </td>
                    <td className="n nowrap">{formatDuration(r.durationSec)}</td>
                    <td className="n">{show(rs.articlesAdded)}</td>
                    <td className="n hide-m">{show(rs.storiesCreated)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      ) : null}

      {raw.length > 0 ? (
        <details className="raw">
          <summary>כל המונים של הריצה האחרונה</summary>
          <dl dir="ltr">
            {raw.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd className="num">{nf(v)}</dd>
              </div>
            ))}
          </dl>
        </details>
      ) : null}
    </div>
  );
}
