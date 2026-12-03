import { formatAge, formatDayMonth, formatTime } from '@/lib/format';
import { getPipelineStatus } from '@/lib/queries';
import type { PipelineRunView } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'סטטוס', robots: { index: false } };

const STATUS: Record<string, { label: string; cls: string }> = {
  OK: { label: 'תקין', cls: 'ok' },
  PARTIAL: { label: 'חלקי', cls: '' },
  RUNNING: { label: 'רץ עכשיו', cls: '' },
  FAILED: { label: 'נכשל', cls: 'bad' },
};

const COUNT_LABEL: Record<string, string> = {
  fetched: 'נאספו',
  inserted: 'חדשות',
  embedded: 'קודדו',
  stories_new: 'סיפורים חדשים',
  stories_updated: 'סיפורים עודכנו',
  summarised: 'סוכמו',
  summarized: 'סוכמו',
};

function duration(sec: number | null): string {
  if (sec === null) return '—';
  return sec < 90 ? `${sec} שנ׳` : `${Math.round(sec / 60)} דק׳`;
}

function Counts({ run }: { run: PipelineRunView }) {
  const entries = Object.entries(run.counts);
  if (entries.length === 0) return <span className="muted">—</span>;
  return (
    <span className="muted">
      {entries.map(([k, v], i) => (
        <span key={k}>
          {i > 0 ? ' · ' : ''}
          {COUNT_LABEL[k] ?? k} <b className="num">{v}</b>
        </span>
      ))}
    </span>
  );
}

export default async function StatusPage() {
  const now = new Date();
  const { runs, lastOk, stats, articlesLast24h } = await getPipelineStatus(now);
  const last = runs[0] ?? null;
  const fresh = lastOk ? now.getTime() - Date.parse(lastOk.finishedAt ?? lastOk.startedAt) < 3600_000 : false;
  const st = last ? (STATUS[last.status] ?? { label: last.status, cls: '' }) : null;
  return (
    <div className="wrap">
      <header className="page-head">
        <div className="kicker">
          <span className={`status-dot ${fresh ? 'ok' : 'bad'}`} />
          <b>{fresh ? 'הנתונים עדכניים' : 'הנתונים לא עודכנו בשעה האחרונה'}</b>
        </div>
        <h1 className="h-xl">סטטוס</h1>
        <p className="lede">כל ריצה של צינור האיסוף נרשמת כאן: מתי היא רצה, כמה זמן לקחה ומה היא עשתה.</p>
      </header>
      <div className="stat-grid">
        <div className="stat">
          <div className={`v ${st?.cls ?? ''}`}>{st?.label ?? 'אין ריצות'}</div>
          <div className="k">הריצה האחרונה{last ? ` · ${formatAge(last.startedAt, now)}` : ''}</div>
        </div>
        <div className="stat">
          <div className="v num">{lastOk ? formatAge(lastOk.finishedAt ?? lastOk.startedAt, now) : '—'}</div>
          <div className="k">ריצה מוצלחת אחרונה</div>
        </div>
        <div className="stat">
          <div className="v num">{articlesLast24h.toLocaleString('he-IL')}</div>
          <div className="k">כתבות ב־24 השעות האחרונות</div>
        </div>
        <div className="stat">
          <div className="v num">{stats.storyCount.toLocaleString('he-IL')}</div>
          <div className="k">סיפורים · {stats.sourceCount} מקורות</div>
        </div>
      </div>
      <section className="block">
        <h2 className="sec-title">
          ריצות אחרונות <span>שעון ישראל</span>
        </h2>
        {runs.length === 0 ? (
          <p className="empty-note">עוד לא נרשמה אף ריצה של צינור האיסוף.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>התחלה</th>
                <th>מצב</th>
                <th className="n">משך</th>
                <th className="hide-m">מה נעשה</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => {
                const s = STATUS[r.status] ?? { label: r.status, cls: '' };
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
                    <td className="n nowrap">{duration(r.durationSec)}</td>
                    <td className="hide-m">
                      <Counts run={r} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
