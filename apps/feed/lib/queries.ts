/**
 * The only module that talks to the database (schema v2). Every query uses an explicit `select`
 * (never `include`), so embeddings, centroids and other heavy columns can't reach a page or the browser.
 * Rows go through lib/view.ts and leave as DTOs from lib/types.ts.
 */

import { type Prisma, prisma } from '@zaviot/db';
import { cache } from 'react';
import { dayRange } from './days';
import { arrangeFeed, type HomeFeed } from './feed';
import { isJunkSource, JUNK_NAMES, toOutlet } from './outlets';
import { toPrismaTopic, toTopicSlug } from './topics';
import type {
  ArchiveDay,
  Flash,
  OutletProfile,
  PipelineRunView,
  PipelineStatus,
  SiteStats,
  SourceRow,
  StoryDetail,
  StoryListItem,
  TopicSlug,
} from './types';
import { isMultiSource, iso, type RawStory, toHeadline, toStoryDetail, toStoryListItem } from './view';

const sourceSelect = {
  id: true,
  name: true,
  slug: true,
  lean: true,
  owner: true,
  sector: true,
  curated: true,
} as const;

const articleSelect = {
  id: true,
  title: true,
  url: true,
  publishedAt: true,
  topic: true,
  storySimilarity: true,
  source: { select: sourceSelect },
} as const satisfies Prisma.ArticleSelect;

const storySelect = {
  id: true,
  title: true,
  topic: true,
  summary: true,
  summaryUpdatedAt: true,
  blindspot: true,
  lastActivityAt: true,
  articles: { select: articleSelect, where: { kind: 'ARTICLE' } },
} as const satisfies Prisma.StorySelect;

/** Stories a list page considers (after the >= 2 sources filter in SQL). */
const LIST_TAKE = 60;

async function listStories(where: Prisma.StoryWhereInput, take = LIST_TAKE): Promise<StoryListItem[]> {
  const rows = await prisma.story.findMany({
    where: { sourceCount: { gte: 2 }, ...where },
    select: storySelect,
    orderBy: { lastActivityAt: 'desc' },
    take,
  });
  // sourceCount counts every source; the view drops non-publishers, so re-check.
  return rows.map((r) => toStoryListItem(r as RawStory)).filter(isMultiSource);
}

export const getHomeFeed = cache(async (): Promise<HomeFeed> => arrangeFeed(await listStories({})));

/** Story.topic when the pipeline set it; otherwise stories whose articles carry the topic. */
export const getTopicFeed = cache(async (topic: TopicSlug): Promise<StoryListItem[]> => {
  const t = toPrismaTopic(topic);
  const rows = await listStories({ OR: [{ topic: t }, { topic: null, articles: { some: { topic: t } } }] });
  return rows.filter((s) => s.topic === topic);
});

export const getBlindspots = cache(() => listStories({ blindspot: { not: null } }, 40));

export const getStory = cache(async (id: string): Promise<StoryDetail | null> => {
  const row = await prisma.story.findUnique({ where: { id }, select: storySelect });
  return row ? toStoryDetail(row as RawStory) : null;
});

/**
 * Stories near this one: similar title (pg_trgm), same topic as a tiebreak, within a week of it.
 * Trigram similarity on Hebrew titles is rough, so a floor keeps unrelated stories out.
 */
export const getRelatedStories = cache(async (id: string, limit = 4): Promise<StoryListItem[]> => {
  const ids = await prisma.$queryRaw<{ id: string }[]>`
    select s.id
    from story s, (select title, topic, last_activity_at from story where id = ${id}) me
    where s.id <> ${id}
      and s.source_count >= 2
      and s.last_activity_at between me.last_activity_at - interval '7 days'
                                 and me.last_activity_at + interval '7 days'
      and similarity(s.title, me.title) + case when s.topic = me.topic then 0.08 else 0 end >= 0.2
    order by similarity(s.title, me.title) + case when s.topic = me.topic then 0.08 else 0 end desc,
             s.source_count desc
    limit ${limit}`;
  if (ids.length === 0) return [];
  const order = new Map(ids.map((r, i) => [r.id, i]));
  const rows = await prisma.story.findMany({
    where: { id: { in: ids.map((r) => r.id) } },
    select: storySelect,
  });
  return rows
    .map((r) => toStoryListItem(r as RawStory))
    .filter(isMultiSource)
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
});

/** Story ids to prerender at build time; the rest render on first visit and are then cached. */
export async function getRecentStoryIds(limit = 20): Promise<string[]> {
  const rows = await prisma.story.findMany({
    where: { sourceCount: { gte: 2 } },
    select: { id: true },
    orderBy: { lastActivityAt: 'desc' },
    take: limit,
  });
  return rows.map((r) => r.id);
}

/** Stories for the sitemap: id and last change, newest first. */
export async function getSitemapStories(limit = 5000): Promise<{ id: string; updatedAt: Date }[]> {
  const rows = await prisma.story.findMany({
    where: { sourceCount: { gte: 2 } },
    select: { id: true, lastActivityAt: true },
    orderBy: { lastActivityAt: 'desc' },
    take: limit,
  });
  return rows.map((r) => ({ id: r.id, updatedAt: r.lastActivityAt }));
}

/**
 * Every day with at least one multi-source story: counts and its widest story, newest day first.
 * "Multi-source" is the same rule the day page applies (2+ publishers once junk sources are dropped),
 * so the count here matches the edition.
 */
export const getArchiveDays = cache(async (): Promise<ArchiveDay[]> => {
  const rows = await prisma.$queryRaw<
    {
      day: string;
      stories: bigint;
      blindspots: bigint;
      top_id: string;
      top_title: string;
      top_sources: number;
    }[]
  >`
    with s as (
      select id, title, source_count, article_count, blindspot,
             to_char(first_published_at at time zone 'Asia/Jerusalem', 'YYYY-MM-DD') as day
      from story st
      where source_count >= 2 and first_published_at is not null
        and (select count(distinct a.source_id) from article a join source so on so.id = a.source_id
             where a.story_id = st.id and lower(so.name) <> all(${JUNK_NAMES.map((n) => n.toLowerCase())}::text[])) >= 2
    ),
    counts as (
      select day, count(*) as stories, count(blindspot) as blindspots from s group by day
    ),
    tops as (
      select distinct on (day) day, id as top_id, title as top_title, source_count as top_sources
      from s order by day, source_count desc, article_count desc
    )
    select c.day, c.stories, c.blindspots, t.top_id, t.top_title, t.top_sources
    from counts c join tops t using (day)
    order by c.day desc`;
  return rows.map((r) => ({
    day: r.day,
    storyCount: Number(r.stories),
    blindspotCount: Number(r.blindspots),
    top: { id: r.top_id, title: r.top_title.trim(), sourceCount: r.top_sources },
  }));
});

/** One day's edition: the stories first reported that Israel day, widest coverage first. */
export const getDayStories = cache(async (ymd: string): Promise<StoryListItem[]> => {
  const { start, end } = dayRange(ymd);
  const rows = await prisma.story.findMany({
    where: { sourceCount: { gte: 2 }, firstPublishedAt: { gte: start, lt: end } },
    select: storySelect,
    orderBy: [{ sourceCount: 'desc' }, { articleCount: 'desc' }],
    take: 120,
  });
  return rows.map((r) => toStoryListItem(r as RawStory)).filter(isMultiSource);
});

/** Curated outlet slugs, for prerendering outlet pages. */
export async function getOutletSlugs(): Promise<string[]> {
  const rows = await prisma.source.findMany({ where: { curated: true }, select: { slug: true } });
  return rows.map((r) => r.slug);
}

/** An outlet's page: who it is, how it covers, its latest stories with its own headlines. */
export const getOutletProfile = cache(async (slug: string): Promise<OutletProfile | null> => {
  const src = await prisma.source.findFirst({
    where: { slug, curated: true },
    select: { ...sourceSelect, domain: true, homepageUrl: true },
  });
  if (!src) return null;
  const [articles, stats, topics, rows] = await Promise.all([
    prisma.article.aggregate({
      where: { sourceId: src.id },
      _count: { _all: true },
      _min: { publishedAt: true },
      _max: { publishedAt: true },
    }),
    prisma.$queryRaw<{ stories: bigint; firsts: bigint; blindspots: bigint }[]>`
      select count(*) as stories,
             count(*) filter (where s.first_source_id = ${src.id}) as firsts,
             count(s.blindspot) as blindspots
      from story s
      where s.source_count >= 2
        and exists (select 1 from article a where a.story_id = s.id and a.source_id = ${src.id})`,
    prisma.$queryRaw<{ topic: string | null; n: bigint }[]>`
      select s.topic::text as topic, count(*) as n
      from story s
      where s.source_count >= 2 and s.topic is not null
        and exists (select 1 from article a where a.story_id = s.id and a.source_id = ${src.id})
      group by s.topic order by n desc`,
    prisma.story.findMany({
      where: { sourceCount: { gte: 2 }, articles: { some: { sourceId: src.id } } },
      select: storySelect,
      orderBy: { lastActivityAt: 'desc' },
      take: 30,
    }),
  ]);
  const st = stats[0];
  const outlet = toOutlet(src);
  return {
    outlet,
    homepage: src.homepageUrl && !src.homepageUrl.includes('unknown.local') ? src.homepageUrl : null,
    domain: src.domain,
    articleCount: articles._count._all,
    storyCount: Number(st?.stories ?? 0),
    firstCount: Number(st?.firsts ?? 0),
    blindspotCount: Number(st?.blindspots ?? 0),
    firstSeenAt: iso(articles._min.publishedAt),
    lastSeenAt: iso(articles._max.publishedAt),
    topics: topics.flatMap((t) => {
      const topic = toTopicSlug(t.topic);
      return topic ? [{ topic, count: Number(t.n) }] : [];
    }),
    recent: rows
      .map((r) => {
        const story = toStoryListItem(r as RawStory);
        const own = r.articles
          .filter((a) => a.source.id === src.id)
          .sort((a, b) => (a.publishedAt?.getTime() ?? 0) - (b.publishedAt?.getTime() ?? 0))[0];
        return {
          story,
          headline: own ? toHeadline(own, outlet) : null,
          first: story.firstOutlet?.id === src.id,
        };
      })
      .filter((x) => isMultiSource(x.story)),
  };
});

/** Title search over stories and their articles (trigram GIN indexes back the ILIKE). */
export const searchStories = cache(async (q: string): Promise<StoryListItem[]> => {
  const term = q.trim().slice(0, 80);
  if (term.length < 2) return [];
  return listStories(
    {
      OR: [
        { title: { contains: term, mode: 'insensitive' } },
        { articles: { some: { title: { contains: term, mode: 'insensitive' } } } },
      ],
    },
    40,
  );
});

/** Breaking-news items (Article.kind = FLASH), newest first. */
export const getFlashes = cache(async (limit = 80): Promise<Flash[]> => {
  const rows = await prisma.article.findMany({
    where: { kind: 'FLASH' },
    select: {
      id: true,
      title: true,
      url: true,
      publishedAt: true,
      ingestedAt: true,
      source: { select: sourceSelect },
    },
    orderBy: [{ publishedAt: { sort: 'desc', nulls: 'last' } }, { ingestedAt: 'desc' }],
    take: limit,
  });
  // Sorted again by the time shown (publish time, else ingest time), so an undated flash lands in place.
  return rows
    .filter((r) => !isJunkSource(r.source.name))
    .map((r) => ({ r, at: r.publishedAt ?? r.ingestedAt }))
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .map(({ r, at }) => ({
      id: r.id,
      title: r.title.trim(),
      url: r.url,
      publishedAt: at.toISOString(),
      outlet: toOutlet(r.source),
    }));
});

/** The curated outlet registry with how much each one appears. */
export const getSources = cache(async (): Promise<SourceRow[]> => {
  const [sources, perSource, storiesPerSource] = await Promise.all([
    prisma.source.findMany({ where: { curated: true }, select: sourceSelect }),
    prisma.article.groupBy({
      by: ['sourceId'],
      where: { source: { curated: true } },
      _count: { _all: true },
      _max: { publishedAt: true },
    }),
    prisma.$queryRaw<{ source_id: string; n: bigint }[]>`
      select a.source_id, count(distinct a.story_id) as n
      from article a join source s on s.id = a.source_id join story st on st.id = a.story_id
      where s.curated and st.source_count >= 2
      group by a.source_id`,
  ]);
  const counts = new Map(perSource.map((g) => [g.sourceId, g]));
  const stories = new Map(storiesPerSource.map((r) => [r.source_id, Number(r.n)]));
  return sources
    .map((s) => ({
      outlet: toOutlet(s),
      articleCount: counts.get(s.id)?._count._all ?? 0,
      storyCount: stories.get(s.id) ?? 0,
      lastSeenAt: iso(counts.get(s.id)?._max.publishedAt),
    }))
    .sort(
      (a, b) =>
        b.storyCount - a.storyCount ||
        b.articleCount - a.articleCount ||
        a.outlet.name.localeCompare(b.outlet.name, 'he'),
    );
});

export const getSiteStats = cache(async (): Promise<SiteStats> => {
  const [storyCount, sourceCount, latest] = await Promise.all([
    prisma.story.count({ where: { sourceCount: { gte: 2 } } }),
    prisma.source.count({ where: { curated: true } }),
    prisma.article.aggregate({ _max: { publishedAt: true } }),
  ]);
  return { storyCount, sourceCount, latestAt: iso(latest._max.publishedAt) };
});

function toRunView(r: {
  id: string;
  startedAt: Date;
  finishedAt: Date | null;
  status: string;
  counts: Prisma.JsonValue;
  error: string | null;
}): PipelineRunView {
  const counts: Record<string, number> = {};
  if (r.counts && typeof r.counts === 'object' && !Array.isArray(r.counts)) {
    for (const [k, v] of Object.entries(r.counts)) if (typeof v === 'number') counts[k] = v;
  }
  return {
    id: r.id,
    startedAt: r.startedAt.toISOString(),
    finishedAt: iso(r.finishedAt),
    status: r.status,
    durationSec: r.finishedAt ? Math.round((r.finishedAt.getTime() - r.startedAt.getTime()) / 1000) : null,
    counts,
    error: r.error ? r.error.slice(0, 300) : null,
  };
}

/** For /status: the latest runs and how fresh the data is. Rendered per request, not cached. */
export async function getPipelineStatus(now = new Date()): Promise<PipelineStatus> {
  const dayAgo = new Date(now.getTime() - 24 * 3600_000);
  const runSelect = { id: true, startedAt: true, finishedAt: true, status: true, counts: true, error: true };
  const [runs, lastOk, stats, articlesLast24h, feedTotal, failing] = await Promise.all([
    prisma.pipelineRun.findMany({ select: runSelect, orderBy: { startedAt: 'desc' }, take: 20 }),
    prisma.pipelineRun.findFirst({
      where: { status: { in: ['OK', 'PARTIAL'] } },
      select: runSelect,
      orderBy: { startedAt: 'desc' },
    }),
    getSiteStats(),
    prisma.article.count({ where: { ingestedAt: { gte: dayAgo } } }),
    prisma.sourceFeed.count({ where: { enabled: true } }),
    prisma.sourceFeed.findMany({
      where: { enabled: true, consecutiveFailures: { gt: 0 } },
      select: {
        url: true,
        lastError: true,
        lastOkAt: true,
        consecutiveFailures: true,
        source: { select: { name: true } },
      },
      orderBy: [{ consecutiveFailures: 'desc' }, { url: 'asc' }],
    }),
  ]);
  return {
    runs: runs.map(toRunView),
    lastOk: lastOk ? toRunView(lastOk) : null,
    stats,
    articlesLast24h,
    feeds: {
      total: feedTotal,
      failing: failing.map((f) => ({
        outlet: f.source?.name ?? 'Google News',
        url: f.url,
        error: f.lastError,
        failures: f.consecutiveFailures,
        lastOkAt: iso(f.lastOkAt),
      })),
    },
  };
}

/** For /api/health: the last successful run and the newest article. */
export async function getHealth(): Promise<{ lastOkAt: string | null; latestArticleAt: string | null }> {
  const [lastOk, latest] = await Promise.all([
    prisma.pipelineRun.findFirst({
      where: { status: { in: ['OK', 'PARTIAL'] } },
      select: { finishedAt: true, startedAt: true },
      orderBy: { startedAt: 'desc' },
    }),
    prisma.article.aggregate({ _max: { ingestedAt: true } }),
  ]);
  return {
    lastOkAt: iso(lastOk?.finishedAt ?? lastOk?.startedAt),
    latestArticleAt: iso(latest._max.ingestedAt),
  };
}
