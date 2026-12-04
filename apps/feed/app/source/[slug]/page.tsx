import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { SourceCount } from '@/components/story/StoryRow';
import { LeanBar } from '@/components/ui/LeanBar';
import { Swatch } from '@/components/ui/Outlet';
import { When } from '@/components/ui/When';
import { formatDayMonth } from '@/lib/format';
import { LEAN_LABEL } from '@/lib/lean';
import { getOutletProfile, getOutletSlugs } from '@/lib/queries';
import { topicLabel } from '@/lib/topics';

export const revalidate = 900;

type Params = { params: Promise<{ slug: string }> };

export async function generateStaticParams() {
  return (await getOutletSlugs()).map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const p = await getOutletProfile((await params).slug);
  if (!p) return { title: 'מקור לא נמצא' };
  const lean = p.outlet.lean ? `נטייה: ${LEAN_LABEL[p.outlet.lean]}. ` : '';
  return {
    title: `${p.outlet.name}: איך הוא מסקר`,
    description: `${lean}${p.storyCount} סיפורים, ${p.firstCount} מהם דיווח ראשון. הכותרות של ${p.outlet.name} לצד מה שכתבו כל השאר.`,
    alternates: { canonical: `/source/${p.outlet.slug}` },
  };
}

function pct(n: number, of: number): string {
  return of > 0 ? `${Math.round((n / of) * 100)}%` : '—';
}

export default async function OutletPage({ params }: Params) {
  const p = await getOutletProfile((await params).slug);
  if (!p) notFound();
  const { outlet } = p;
  const topicTotal = p.topics.reduce((n, t) => n + t.count, 0);
  const ref = p.recent[0]?.story.updatedAt ?? p.lastSeenAt;

  return (
    <div className="wrap">
      <nav className="crumb" aria-label="מיקום">
        <Link href="/sources">מקורות ובעלות</Link>
        <span aria-hidden="true">›</span>
        <span>{outlet.name}</span>
      </nav>
      <header className="outlet-head">
        <div className="kicker">
          <Swatch lean={outlet.lean} />
          <b>{outlet.lean ? LEAN_LABEL[outlet.lean] : 'ללא סיווג על הציר'}</b>
          {outlet.sector ? <span>· {outlet.sector}</span> : null}
        </div>
        <h1 className="h-xl">{outlet.name}</h1>
        <p className="facts">
          <span>
            בעלות: <b>{outlet.owner ? <bdi>{outlet.owner}</bdi> : 'לא ידוע'}</b>
          </span>
          {p.homepage && p.domain ? (
            <a href={p.homepage} target="_blank" rel="noopener noreferrer" className="u">
              <bdi>{p.domain}</bdi> ↗
            </a>
          ) : null}
          {p.firstSeenAt ? <span className="num">נאסף מאז {formatDayMonth(p.firstSeenAt)}</span> : null}
        </p>
      </header>

      <div className="stat-grid">
        <div className="stat">
          <div className="v num">{p.storyCount.toLocaleString('he-IL')}</div>
          <div className="k">סיפורים שסיקר</div>
        </div>
        <div className="stat">
          <div className="v num">{pct(p.firstCount, p.storyCount)}</div>
          <div className="k">מהם דיווח ראשון ({p.firstCount})</div>
        </div>
        <div className="stat">
          <div className="v num">{p.blindspotCount}</div>
          <div className="k">נקודות עיוורות שסיקר</div>
        </div>
        <div className="stat">
          <div className="v num">{p.articleCount.toLocaleString('he-IL')}</div>
          <div className="k">כתבות שנאספו</div>
        </div>
      </div>

      <div className="two">
        <div>
          <h2 className="sec-title">
            הסיפורים האחרונים <span>מול הכותרת הניטרלית</span>
          </h2>
          {p.recent.length === 0 ? (
            <p className="empty-note">עוד אין סיפורים משותפים עם מקורות אחרים.</p>
          ) : (
            <ol className="os-list">
              {p.recent.map(({ story, headline, first }) => (
                <li key={story.id} className="os">
                  <div className="kicker">
                    {topicLabel(story.topic) ? <b>{topicLabel(story.topic)}</b> : null}
                    <span className="num">
                      <When at={story.firstAt ?? story.updatedAt} day={ref} />
                    </span>
                    {first ? <span className="first-badge">דיווח ראשון</span> : null}
                  </div>
                  <h3 className="h-s">
                    <Link href={`/story/${story.id}`} className="hl-link stretch">
                      {story.title}
                    </Link>
                  </h3>
                  {headline && headline.title !== story.title ? (
                    <p className="own">
                      <b>{outlet.name}:</b> {headline.title}
                    </p>
                  ) : null}
                  <div className="os-meta">
                    <LeanBar coverage={story.coverage} size="thin" />
                    <SourceCount story={story} />
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
        <aside className="side" aria-label="פרופיל">
          {p.topics.length > 0 ? (
            <section>
              <div className="sec-title">על מה הוא מדווח</div>
              <ul className="bars">
                {p.topics.slice(0, 8).map((t) => (
                  <li key={t.topic}>
                    <span className="bl">{topicLabel(t.topic)}</span>
                    <span className="bt" aria-hidden="true">
                      <i style={{ width: pct(t.count, p.topics[0].count) }} />
                    </span>
                    <span className="bv num">{pct(t.count, topicTotal)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <section>
            <div className="sec-title">איך סיווגנו אותו</div>
            <p className="small muted">
              המיקום על הציר נקבע לפי הקהל של כלי התקשורת ולפי מקורות ציבוריים (סקרי המכון הישראלי לדמוקרטיה,
              מחקרי תקשורת). מרכז־שמאל נספר עם השמאל ומרכז־ימין עם הימין. זו החלטה עריכתית, לא עובדה.{' '}
              <Link href="/methodology#lean" className="u">
                המתודולוגיה המלאה
              </Link>
            </p>
          </section>
          <section>
            <Link href="/sources" className="btn ghost">
              כל המקורות ←
            </Link>
          </section>
        </aside>
      </div>
    </div>
  );
}
