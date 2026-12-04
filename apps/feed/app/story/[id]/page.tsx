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
import { jsonLd, SITE_NAME, SITE_URL } from '@/lib/site';
import type { StoryDetail } from '@/lib/types';

/** schema.org NewsArticle for the story page: what search engines use for rich results. */
function storyLd(story: StoryDetail) {
  return {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: story.title.slice(0, 110),
    description: story.lede ?? undefined,
    inLanguage: 'he',
    datePublished: story.firstAt ?? story.updatedAt,
    dateModified: story.updatedAt,
    mainEntityOfPage: `${SITE_URL}/story/${story.id}`,
    image: [`${SITE_URL}/story/${story.id}/opengraph-image`],
    author: { '@type': 'Organization', name: SITE_NAME, url: SITE_URL },
    publisher: { '@type': 'Organization', name: SITE_NAME, url: SITE_URL },
    citation: story.articles.slice(0, 20).map((a) => ({
      '@type': 'NewsArticle',
      headline: a.title,
      url: a.url,
      publisher: { '@type': 'Organization', name: a.outlet.name },
    })),
  };
}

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
  return {
    title: story.title,
    description,
    alternates: { canonical: `/story/${story.id}` },
    openGraph: {
      title: story.title,
      description,
      type: 'article',
      publishedTime: story.firstAt ?? undefined,
      modifiedTime: story.updatedAt,
    },
  };
}

export default async function StoryPage({ params }: Params) {
  const story = await getStory((await params).id);
  if (!story) notFound();
  return (
    <div className="wrap">
      <script
        type="application/ld+json"
        // biome-ignore lint/security/noDangerouslySetInnerHtml: escaped JSON-LD built from our own data
        dangerouslySetInnerHTML={{ __html: jsonLd(storyLd(story)) }}
      />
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
