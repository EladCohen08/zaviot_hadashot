import Link from 'next/link';
import { MediaDiet } from '@/components/site/MediaDiet';
import { VisitMarks } from '@/components/site/VisitMarks';
import { BlindspotCard } from '@/components/story/BlindspotCard';
import { FlashList } from '@/components/story/FlashList';
import { LeadStory } from '@/components/story/LeadStory';
import { StoryList } from '@/components/story/StoryRow';
import { addDays } from '@/lib/days';
import { formatDayMonth, formatTime, israelDay } from '@/lib/format';
import { getFlashes, getHomeFeed } from '@/lib/queries';
import { jsonLd, SITE_NAME, SITE_URL } from '@/lib/site';
import { TOPICS } from '@/lib/topics';

export const revalidate = 300;
export const metadata = { alternates: { canonical: '/' } };

const SITE_LD = jsonLd({
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: SITE_NAME,
  url: SITE_URL,
  inLanguage: 'he',
  potentialAction: {
    '@type': 'SearchAction',
    target: { '@type': 'EntryPoint', urlTemplate: `${SITE_URL}/search?q={search_term_string}` },
    'query-input': 'required name=search_term_string',
  },
});

function newest(times: (string | undefined)[]): string | null {
  let best: string | null = null;
  for (const t of times) if (t && (!best || Date.parse(t) > Date.parse(best))) best = t;
  return best;
}

export default async function HomePage() {
  const [feed, flashes] = await Promise.all([getHomeFeed(), getFlashes(6)]);
  // The newest data time, not the lead's: the lead is the widest story, not necessarily the latest.
  const day = newest([feed.lead, ...feed.stories].map((s) => s?.updatedAt));

  if (!feed.lead) {
    return (
      <div className="wrap empty">
        <h1 className="h-l">עוד אין סיפורים</h1>
        <p>ברגע שהאיסוף הבא ירוץ, הסיפורים יופיעו כאן.</p>
      </div>
    );
  }

  return (
    <div className="wrap">
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: constant escaped JSON-LD */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: SITE_LD }} />
      <div className="dateline num">
        <span>{day ? formatDayMonth(day) : ''}</span>
        <span>{day ? `עודכן ${formatTime(day)}` : ''}</span>
      </div>
      <div className="grid">
        <div>
          <LeadStory story={feed.lead} day={day} />
          <nav className="cats" aria-label="נושאים">
            <Link href="/" aria-current="page">
              הכל
            </Link>
            {TOPICS.map((t) => (
              <Link key={t.slug} href={`/topic/${t.slug}`}>
                {t.label}
              </Link>
            ))}
          </nav>
          <VisitMarks />
          <StoryList stories={feed.stories} day={day} />
          <div className="caught-up">
            <p className="h-s">זה הכל לעכשיו.</p>
            <p className="muted">
              הסיפורים מתעדכנים כל רבע שעה. רוצים להשלים פערים?{' '}
              {day ? (
                <Link href={`/archive/${addDays(israelDay(day), -1)}`} className="u">
                  המהדורה של אתמול
                </Link>
              ) : null}
              {day ? ' · ' : null}
              <Link href="/archive" className="u">
                כל הארכיון
              </Link>
            </p>
          </div>
        </div>

        <aside className="side" aria-label="עוד">
          {feed.blindspot ? (
            <section>
              <div className="sec-title">
                נקודה עיוורת <Link href="/blindspot">סוקר רק בצד אחד ←</Link>
              </div>
              <BlindspotCard story={feed.blindspot} />
            </section>
          ) : null}
          <section>
            <div className="sec-title">
              <span className="live-title">
                <span className="dot" />
                מבזקים
              </span>
              <Link href="/mivzakim">כל המבזקים ←</Link>
            </div>
            {flashes.length > 0 ? (
              <FlashList flashes={flashes} day={flashes[0]?.publishedAt ?? day} />
            ) : (
              <p className="empty-note">אין מבזקים חדשים כרגע.</p>
            )}
          </section>
          <section>
            <div className="sec-title">
              התפריט שלך <span>נשמר רק בדפדפן שלך</span>
            </div>
            <MediaDiet />
          </section>
        </aside>
      </div>
    </div>
  );
}
