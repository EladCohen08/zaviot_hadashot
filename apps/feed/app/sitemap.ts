import type { MetadataRoute } from 'next';
import { getArchiveDays, getOutletSlugs, getSitemapStories } from '@/lib/queries';
import { SITE_URL } from '@/lib/site';
import { TOPICS } from '@/lib/topics';

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [stories, days, outlets] = await Promise.all([
    getSitemapStories(),
    getArchiveDays(),
    getOutletSlugs(),
  ]);
  const now = stories[0]?.updatedAt ?? new Date();
  const page = (path: string, changeFrequency: 'hourly' | 'daily' | 'weekly', priority: number) => ({
    url: `${SITE_URL}${path}`,
    lastModified: now,
    changeFrequency,
    priority,
  });
  return [
    page('/', 'hourly', 1),
    page('/blindspot', 'hourly', 0.9),
    page('/mivzakim', 'hourly', 0.6),
    page('/archive', 'daily', 0.7),
    page('/sources', 'weekly', 0.5),
    page('/methodology', 'weekly', 0.4),
    ...TOPICS.map((t) => page(`/topic/${t.slug}`, 'hourly', 0.7)),
    ...outlets.map((s) => page(`/source/${s}`, 'daily', 0.5)),
    ...days.map((d) => ({
      url: `${SITE_URL}/archive/${d.day}`,
      changeFrequency: 'daily' as const,
      priority: 0.6,
    })),
    ...stories.map((s) => ({
      url: `${SITE_URL}/story/${s.id}`,
      lastModified: s.updatedAt,
      changeFrequency: 'hourly' as const,
      priority: 0.8,
    })),
  ];
}
