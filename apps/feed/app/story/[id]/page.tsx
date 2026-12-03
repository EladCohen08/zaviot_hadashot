import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TrackReading } from '@/components/site/MediaDiet';
import { StoryHeader } from '@/components/story/StoryHeader';
import {
  FramingBlock,
  HeadlineColumns,
  OwnersTable,
  SummaryBlock,
  Timeline,
} from '@/components/story/StorySections';
import { getRecentStoryIds, getStory } from '@/lib/queries';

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
  const story = await getStory((await params).id);
  if (!story) notFound();
  return (
    <div className="wrap">
      <TrackReading storyId={story.id} />
      <StoryHeader story={story} />
      <div className="body">
        <div>
          <SummaryBlock story={story} />
          <HeadlineColumns story={story} />
          <FramingBlock story={story} />
        </div>
        <aside>
          <Timeline story={story} />
          <OwnersTable story={story} />
        </aside>
      </div>
    </div>
  );
}
