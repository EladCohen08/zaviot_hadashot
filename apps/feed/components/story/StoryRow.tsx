import Link from 'next/link';
import { formatDayMonth, formatTime, israelDay } from '@/lib/format';
import { coverageLabel } from '@/lib/lean';
import { topicLabel } from '@/lib/topics';
import type { StoryListItem } from '@/lib/types';
import { LeanBar } from '../ui/LeanBar';
import { When } from '../ui/When';

/** Time on top, the date underneath when it is not the newest day. */
function RowTime({ at, day }: { at: string; day: string | null }) {
  const sameDay = !day || israelDay(at) === israelDay(day);
  return (
    <time dateTime={at}>
      {formatTime(at)}
      {sameDay ? null : <small>{formatDayMonth(at)}</small>}
    </time>
  );
}

export function SourceCount({ story }: { story: StoryListItem }) {
  const label = coverageLabel(story.coverage, story.blindspot);
  const n = story.coverage.total;
  return (
    <span className="cnt">
      <b className="num">{n}</b> {n === 1 ? 'מקור' : 'מקורות'}
      {label ? (
        <>
          {' · '}
          <span className={story.blindspot ? 'blind' : undefined}>{label}</span>
        </>
      ) : null}
    </span>
  );
}

/** One story in a list: time, kicker, serif headline, a contrast line, the mini lean bar. */
export function StoryRow({ story, day }: { story: StoryListItem; day: string | null }) {
  const topic = topicLabel(story.topic);
  const contrast = story.contrast.slice(0, 2);
  return (
    <article className="row">
      <div className="time num">
        <RowTime at={story.firstAt ?? story.updatedAt} day={day} />
      </div>
      <div>
        {story.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            className="thumb"
            src={story.imageUrl}
            alt=""
            width={112}
            height={74}
            loading="lazy"
            decoding="async"
          />
        ) : null}
        <div className="kicker">
          {topic ? <b>{topic}</b> : null}
          <span className="tm-m num">
            {topic ? '· ' : ''}
            <When at={story.firstAt ?? story.updatedAt} day={day} />
          </span>
        </div>
        <h2 className="h-m">
          <Link href={`/story/${story.id}`} className="hl-link stretch">
            {story.title}
          </Link>
        </h2>
        {contrast.length > 0 ? (
          <p className="contrast">
            {contrast.map((h, i) => (
              <span key={h.articleId}>
                {i > 0 ? ' · ' : ''}
                <b>{h.outlet.name}</b>: ״{h.title}״
              </span>
            ))}
          </p>
        ) : null}
      </div>
      <div className="meta">
        <LeanBar coverage={story.coverage} size="thin" />
        <SourceCount story={story} />
      </div>
    </article>
  );
}

export function StoryList({ stories, day }: { stories: StoryListItem[]; day: string | null }) {
  return (
    <div>
      {stories.map((s) => (
        <StoryRow key={s.id} story={s} day={day} />
      ))}
    </div>
  );
}
