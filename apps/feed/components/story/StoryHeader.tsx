import Link from 'next/link';
import { coverageLabel } from '@/lib/lean';
import { SITE_URL } from '@/lib/site';
import { topicLabel } from '@/lib/topics';
import type { StoryDetail } from '@/lib/types';
import { LeanBar } from '../ui/LeanBar';
import { When } from '../ui/When';
import { ShareButtons } from './ShareButtons';

const CLS = { left: 'l', center: 'c', right: 'r' } as const;
const LABEL = { left: 'שמאל', center: 'מרכז', right: 'ימין' } as const;

export function CoverageBox({ story }: { story: StoryDetail }) {
  const c = story.coverage;
  const reading = coverageLabel(c, story.blindspot);
  return (
    <div className="covbox">
      <div className="ttl">
        פיזור הסיקור <span>לפי נטיית המקור</span>
      </div>
      <LeanBar coverage={c} size="big" />
      <div className="split3 num">
        {(['left', 'center', 'right'] as const).map((l) => (
          <div key={l}>
            <b>{c[l]}</b>
            <i className={`sw ${CLS[l]}`} />
            {LABEL[l]}
          </div>
        ))}
      </div>
      <div className="hr" />
      <div className="small muted">
        {reading ? `${reading}. ` : ''}
        {c.unrated > 0 ? `${c.unrated} ללא סיווג. ` : ''}
        <Link href="/methodology#lean" className="u">
          איך אנחנו מסווגים מקורות
        </Link>
      </div>
    </div>
  );
}

export function StoryHeader({ story }: { story: StoryDetail }) {
  const topic = topicLabel(story.topic);
  return (
    <>
      <nav className="crumb" aria-label="פירורי לחם">
        <Link href="/">ראשי</Link>
        {topic && story.topic ? (
          <>
            <span aria-hidden="true">‹</span>
            <Link href={`/topic/${story.topic}`}>{topic}</Link>
          </>
        ) : null}
      </nav>
      <header className="head">
        <div>
          <div className="kicker">
            {topic ? <b>{topic}</b> : null}
            {story.blindspot ? <span className="badge-blind">◐ נקודה עיוורת</span> : null}
          </div>
          <h1 className="h-xl">{story.title}</h1>
          <div className="facts num">
            {story.firstAt && story.firstOutlet ? (
              <span>
                דווח לראשונה{' '}
                <b>
                  <When at={story.firstAt} day={null} />
                </b>{' '}
                · {story.firstOutlet.name}
              </span>
            ) : null}
            <span>
              עודכן{' '}
              <b>
                <When at={story.updatedAt} day={story.firstAt} />
              </b>
            </span>
            <span>
              <b>{story.coverage.total}</b> מקורות · <b>{story.articleCount}</b> כתבות
            </span>
          </div>
          <ShareButtons title={story.title} url={`${SITE_URL}/story/${story.id}`} />
        </div>
        <CoverageBox story={story} />
      </header>
    </>
  );
}
