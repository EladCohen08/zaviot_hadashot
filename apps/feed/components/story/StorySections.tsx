import { Fragment } from 'react';
import { LEAN_LABEL } from '@/lib/lean';
import type { Lean, StoryDetail, TimelineArticle } from '@/lib/types';
import { leanClass, OutletName, Swatch } from '../ui/Outlet';
import { When } from '../ui/When';

/** "בקצרה": neutral bullets, each with the outlets it rests on; a calm placeholder until the pipeline writes one. */
export function SummaryBlock({ story }: { story: StoryDetail }) {
  const bullets = story.summary?.bullets ?? [];
  return (
    <section className="block" aria-labelledby="sum-h">
      <h2 className="sec-title" id="sum-h">
        בקצרה <span>סיכום ניטרלי מתוך {story.coverage.total} המקורות</span>
      </h2>
      {bullets.length > 0 ? (
        <>
          <ul className="summary">
            {bullets.map((b) => (
              <li key={b.text}>
                {b.text}
                {b.sources.map((s) => (
                  <Fragment key={s}>
                    {' '}
                    <span className="cite">{s}</span>
                  </Fragment>
                ))}
              </li>
            ))}
          </ul>
          <p className="ai">
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <path d="M12 3v18M3 12h18" />
            </svg>
            נכתב אוטומטית מתוך הכתבות המצוטטות
            {story.summary?.generatedAt ? (
              <>
                {' · '}
                <When at={story.summary.generatedAt} day={null} />
              </>
            ) : null}
          </p>
        </>
      ) : (
        <div className="pending">
          <b>הסיכום הניטרלי עוד לא נכתב.</b> הוא נוצר אוטומטית מתוך הכותרות כשהסיפור מתייצב. בינתיים, הנה איך
          כל צד של המפה מנסח את אותו אירוע.
        </div>
      )}
    </section>
  );
}

const COL_CAP = 5;

function firstPerOutlet(articles: TimelineArticle[]): TimelineArticle[] {
  const seen = new Set<string>();
  return articles.filter((a) => {
    if (seen.has(a.outlet.id)) return false;
    seen.add(a.outlet.id);
    return true;
  });
}

function HeadlineItem({ a, day }: { a: TimelineArticle; day: string }) {
  return (
    <a
      className={`hl${a.offTopic ? ' off' : ''}`}
      href={a.url}
      target="_blank"
      rel="noopener noreferrer"
      data-lean={a.outlet.lean ?? 'none'}
    >
      <div className="o">
        <span>
          {a.outlet.name}
          {a.offTopic ? <span className="flag">פחות קשור</span> : null}
        </span>
        <When at={a.publishedAt} day={day} className="num" />
      </div>
      <div className="t">{a.title}</div>
    </a>
  );
}

/** "אותו אירוע, שלוש כותרות": each outlet's own headline, in its column. Spatial: left column is physically left. */
export function HeadlineColumns({ story }: { story: StoryDetail }) {
  const firsts = firstPerOutlet(story.articles);
  const by = (l: Lean) => firsts.filter((a) => a.outlet.lean === l);
  const unrated = firsts.filter((a) => !a.outlet.lean);
  return (
    <section className="block" aria-labelledby="cols-h">
      <h2 className="sec-title" id="cols-h">
        אותו אירוע, שלוש כותרות <span>הכותרת המקורית של כל מקור</span>
      </h2>
      <div className="cols">
        {(['left', 'center', 'right'] as const).map((l) => {
          const items = by(l);
          const off = items.filter((a) => a.offTopic).length;
          return (
            <div className="col" key={l}>
              <div className="lab">
                <Swatch lean={l} />
                {LEAN_LABEL[l]}
                <span className="num">
                  · {items.length}
                  {off > 0 ? ` (${off === 1 ? 'אחד' : off} פחות קשור)` : ''}
                </span>
              </div>
              {items.length === 0 ? (
                <p className="none">אף מקור מה{LEAN_LABEL[l]} לא דיווח.</p>
              ) : (
                <>
                  {items.slice(0, COL_CAP).map((a) => (
                    <HeadlineItem key={a.articleId} a={a} day={story.updatedAt} />
                  ))}
                  {items.length > COL_CAP ? (
                    <a className="small muted u" href="#timeline">
                      ועוד {items.length - COL_CAP} בציר הזמן
                    </a>
                  ) : null}
                </>
              )}
            </div>
          );
        })}
      </div>
      {unrated.length > 0 ? (
        <div className="unrated">
          מקורות ללא סיווג ({unrated.length}): {unrated.map((a) => a.outlet.name).join(', ')}
        </div>
      ) : null}
    </section>
  );
}

/** "מה שונה": how each side frames it, from the summary. Hidden until the summary exists. */
export function FramingBlock({ story }: { story: StoryDetail }) {
  const notes = story.summary?.framing ?? [];
  if (notes.length === 0) return null;
  return (
    <section className="block" aria-labelledby="diff-h">
      <h2 className="sec-title" id="diff-h">
        מה שונה בין הסיפורים <span>השוואת מסגור</span>
      </h2>
      <ol className="diffs">
        {notes.map((n, i) => (
          <li className="diff" key={n.text}>
            <span className="n num">{i + 1}</span>
            <div>
              {n.side || n.outlets.length > 0 ? (
                <b>
                  {n.side ? <Swatch lean={n.side} /> : null}
                  {n.outlets.length > 0 ? n.outlets.join(', ') : LEAN_LABEL[n.side as Lean]}.
                </b>
              ) : null}{' '}
              {n.text}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

const TIMELINE_CAP = 30;

/** "ציר זמן": who reported when; the first is marked, weak matches are faded. */
export function Timeline({ story }: { story: StoryDetail }) {
  const items = story.articles.slice(0, TIMELINE_CAP);
  const firstId = story.articles.find((a) => a.publishedAt)?.articleId;
  return (
    <section className="block" id="timeline" aria-labelledby="tl-h">
      <h2 className="sec-title" id="tl-h">
        ציר זמן <span>מי דיווח מתי</span>
      </h2>
      <ol className="tl num">
        {items.map((a) => (
          <li key={a.articleId}>
            <a
              className={`ev${a.articleId === firstId ? ' first' : ''}${a.offTopic ? ' off' : ''}`}
              href={a.url}
              target="_blank"
              rel="noopener noreferrer"
              data-lean={a.outlet.lean ?? 'none'}
            >
              <div className="m">
                <b>
                  <When at={a.publishedAt} day={story.updatedAt} />
                </b>
                {a.publishedAt ? ' · ' : ''}
                {a.outlet.name}
                {a.articleId === firstId ? ' · ראשון' : ''}
                {a.offTopic ? <span className="flag">פחות קשור</span> : null}
              </div>
              <div className="t">{a.title}</div>
            </a>
          </li>
        ))}
      </ol>
      {story.articles.length > TIMELINE_CAP ? (
        <p className="small muted">ועוד {story.articles.length - TIMELINE_CAP} כתבות.</p>
      ) : null}
    </section>
  );
}

/** "מי מסקר": outlets, their lean and owner. */
export function OwnersTable({ story }: { story: StoryDetail }) {
  return (
    <section className="block" aria-labelledby="own-h">
      <h2 className="sec-title" id="own-h">
        מי מסקר <span>בעלות</span>
      </h2>
      <table className="otable">
        <tbody>
          {story.outlets.map((o) => (
            <tr key={o.id}>
              <td>
                <i className={`sw ${leanClass(o.lean)}`} aria-hidden="true" />
                <OutletName outlet={o} />
                {o.sector ? <span className="muted small"> · {o.sector}</span> : null}
              </td>
              <td>{o.owner ? <bdi>{o.owner}</bdi> : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
