import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ListPage } from '@/components/story/ListPage';
import { getTopicFeed } from '@/lib/queries';
import { isTopicSlug, TOPICS, topicLabel } from '@/lib/topics';

export const revalidate = 300;

type Params = { params: Promise<{ slug: string }> };

export function generateStaticParams() {
  return TOPICS.map((t) => ({ slug: t.slug }));
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  return { title: isTopicSlug(slug) ? (topicLabel(slug) ?? undefined) : undefined };
}

export default async function TopicPage({ params }: Params) {
  const { slug } = await params;
  if (!isTopicSlug(slug)) notFound();
  const stories = await getTopicFeed(slug);
  return (
    <ListPage
      kicker={<b>מדור</b>}
      title={topicLabel(slug) ?? ''}
      stories={stories}
      active={slug}
      empty={<p>אין כרגע סיפורים במדור הזה שסוקרו ביותר ממקור אחד.</p>}
    />
  );
}
