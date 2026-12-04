import Link from 'next/link';
import { TOPICS } from '@/lib/topics';
import type { StoryListItem, TopicSlug } from '@/lib/types';
import { StoryList } from './StoryRow';

/** Header + topic chips + rows: the shared frame of topic, blindspot and search pages. */
export function ListPage({
  kicker,
  title,
  intro,
  stories,
  active,
  empty,
  aside,
  hero,
}: {
  kicker?: React.ReactNode;
  title: string;
  intro?: React.ReactNode;
  stories: StoryListItem[];
  active?: TopicSlug | 'all' | null;
  empty: React.ReactNode;
  aside?: React.ReactNode;
  /** Shown above the list, under the header. */
  hero?: React.ReactNode;
}) {
  const day = new Date().toISOString();
  return (
    <div className="wrap">
      <header className="page-head">
        {kicker ? <div className="kicker">{kicker}</div> : null}
        <h1 className="h-xl">{title}</h1>
        {intro ? (
          typeof intro === 'string' ? (
            <p className="lede">{intro}</p>
          ) : (
            <div className="lede">{intro}</div>
          )
        ) : null}
      </header>
      <div className={aside ? 'two' : undefined}>
        <div>
          {hero}
          {active !== null && active !== undefined ? (
            <nav className="cats" aria-label="נושאים">
              <Link href="/" aria-current={active === 'all' ? 'page' : undefined}>
                הכל
              </Link>
              {TOPICS.map((t) => (
                <Link
                  key={t.slug}
                  href={`/topic/${t.slug}`}
                  aria-current={active === t.slug ? 'page' : undefined}
                >
                  {t.label}
                </Link>
              ))}
            </nav>
          ) : null}
          {stories.length > 0 ? (
            <StoryList stories={stories} day={day} />
          ) : empty ? (
            <div className="empty">{empty}</div>
          ) : null}
        </div>
        {aside ? <aside className="side">{aside}</aside> : null}
      </div>
    </div>
  );
}
