import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { TrackReading } from '@/components/site/MediaDiet';
import { StoryHeader } from '@/components/story/StoryHeader';
import { StoryList } from '@/components/story/StoryRow';
import {
  FramingBlock,
  HeadlineColumns,
  OwnersTable,
  SummaryBlock,
  Timeline,
} from '@/components/story/StorySections';
import { formatDayShort } from '@/lib/days';
import { israelDay } from '@/lib/format';
import { getRecentStoryIds, getRelatedStories, getStory } from '@/lib/queries';
import { topicLabel } from '@/lib/topics';

export const revalidate = 300;

type Params = { params: Promise<{ id: string }> };

export async function generateStaticParams() {
  return (await getRecentStoryIds()).map((id) => ({ id }));
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const story = await getStory((await params).id);
  if (!story) return { title: 'סיפור לא נמצא' };
  const c = story.coverage;
  const description =
    story.lede ??
    `${c.total} מקורות סיקרו: שמאל ${c.left}, מרכז ${c.center}, ימין ${c.right}. כל הכותרות, זו לצד זו.`;
  return { title: story.title, description, openGraph: { title: story.title, description, type: 'article' } };
}

export default async function StoryPage({ params }: Params) {
  const { id } = await params;
  const [story, related] = await Promise.all([getStory(id), getRelatedStories(id)]);
  if (!story) notFound();
  const day = israelDay(story.firstAt ?? story.updatedAt);
  const topic = topicLabel(story.topic);
  return (
    <div className="wrap">
      <TrackReading storyId={story.id} />
      <StoryHeader story={story} />
      <div className="body">
        <div>
          <SummaryBlock story={story} />
          <HeadlineColumns story={story} />
          <FramingBlock story={story} />
          <section className="block" aria-labelledby="rel-h">
            <h2 className="sec-title" id="rel-h">
              {related.length > 0 ? 'סיפורים קשורים' : 'להמשיך לקרוא'}
              <span>מאותו שבוע</span>
            </h2>
            {related.length > 0 ? <StoryList stories={related} day={story.updatedAt} /> : null}
            <p className="next-links">
              <Link href={`/archive/${day}`} className="btn ghost">
                כל הסיפורים של {formatDayShort(day)}
              </Link>
              {topic && story.topic ? (
                <Link href={`/topic/${story.topic}`} className="btn ghost">
                  עוד ב{topic}
                </Link>
              ) : null}
              <Link href="/blindspot" className="btn ghost">
                הנקודות העיוורות של היום
              </Link>
            </p>
          </section>
        </div>
        <aside>
          <Timeline story={story} />
          <OwnersTable story={story} />
        </aside>
      </div>
    </div>
  );
}
