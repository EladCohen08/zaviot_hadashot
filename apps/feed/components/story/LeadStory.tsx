import Link from 'next/link';
import { topicLabel } from '@/lib/topics';
import type { StoryListItem } from '@/lib/types';
import { LeanBar, LeanLegend } from '../ui/LeanBar';
import { leanClass, OutletChips, Swatch } from '../ui/Outlet';
import { When } from '../ui/When';

/** The top story: big serif headline, the bar, and three outlets' own headlines side by side. */
export function LeadStory({ story, day }: { story: StoryListItem; day: string | null }) {
  const topic = topicLabel(story.topic);
  return (
    <article className="lead">
      <div className="kicker">
        {topic ? <b>{topic}</b> : null}
        {topic ? <span aria-hidden="true">·</span> : null}
        <span className="num">{story.coverage.total} מקורות</span>
        {story.firstOutlet && story.firstAt ? (
          <>
            <span aria-hidden="true" className="hide-m">
              ·
            </span>
            <span className="hide-m">
              דווח לראשונה ב־
              <When at={story.firstAt} day={day} /> ע״י {story.firstOutlet.name}
            </span>
          </>
        ) : null}
      </div>
      <h1 className="h-xl">
        <Link href={`/story/${story.id}`} className="hl-link stretch">
          {story.title}
        </Link>
      </h1>
      {story.lede ? <p className="lede">{story.lede}</p> : null}
      <div className="cov">
        <div>
          <LeanBar coverage={story.coverage} />
          <LeanLegend coverage={story.coverage} />
        </div>
        <OutletChips outlets={story.outlets} max={6} />
      </div>
      {story.contrast.length > 0 ? (
        <div className="quotes">
          {story.contrast.map((h) => (
            <div key={h.articleId} className={`q ${leanClass(h.outlet.lean)}`}>
              <div className="who">
                <Swatch lean={h.outlet.lean} />
                {h.outlet.name}
              </div>
              <div className="t">{h.title}</div>
            </div>
          ))}
        </div>
      ) : null}
    </article>
  );
}
