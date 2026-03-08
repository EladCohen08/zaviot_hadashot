/**
 * Scraper pipeline steps. Each function can be run alone or as part of runAll().
 * For high-scale fetch, set DATABASE_URL with: ...&connection_limit=20&pool_timeout=20
 */
import 'dotenv/config';
import pLimit from 'p-limit';
import { prisma, DiscoveryMethod } from '../../../../packages/db/src';
import { logger } from './logger';
import {
  fetchGoogleNewsRssOutput,
  flattenBatches,
} from './scrapers/google-news-rss';
import type { ArticleOutput } from '../types';
import { embedArticleBatch, preloadModel } from './ai/embeddings';
import { runGraphClustering } from './ai/graph-cluster';

/** 10 categories × anchor keywords for laser-focused Google News search. First occurrence of a URL wins that topic. */
const CATEGORY_KEYWORDS: Record<string, string[]> = {
  Military_Security: ['צה״ל', 'חמאס', 'חיזבאללה', 'פיגוע', 'תקיפה'],
  Politics: ['כנסת', 'נתניהו', 'בחירות', 'ממשלה', 'חוק'],
  Economy_Business: ['בורסה', 'אינפלציה', 'מניות', 'ריבית', 'בנק'],
  Technology_Science: ['בינה מלאכותית', 'סטארטאפ', 'הייטק', 'חלל', 'נאסא'],
  Health_Medicine: ['בית חולים', 'משרד הבריאות', 'תרופה', 'מחקר רפואי'],
  World_News: ['אוקראינה', 'ביידן', 'טראמפ', 'אירופה', 'האו״ם'],
  Society_Culture: ['חינוך', 'דמוגרפיה', 'דת ומדינה', 'תרבות', 'אומנות'],
  Crime_Law: ['משטרה', 'פרקליטות', 'מעצר', 'בית משפט', 'חקירה'],
  Environment_Climate: ['אקלים', 'איכות הסביבה', 'מזג אוויר', 'זיהום', 'אנרגיה ירוקה'],
  Sports: ['כדורגל', 'כדורסל', 'ליגת העל', 'אולימפיאדה', 'נבחרת'],
};

type ArticleWithTopic = ArticleOutput & { topic?: string };

/** Log and print a one-line summary when a step finishes. */
function stepSummary(
  step: string,
  durationMs: number,
  success: boolean,
  extra: Record<string, number | string>
): void {
  const parts = Object.entries(extra).map(([k, v]) => `${k}=${v}`);
  const line = `[${step}] ${success ? 'OK' : 'FAIL'} in ${(durationMs / 1000).toFixed(2)}s | ${parts.join(' | ')}`;
  console.log(line);
  logger.info({ step, durationMs, success, ...extra }, 'Step complete');
}

const FETCH_CONCURRENCY = 5;

/**
 * Step 1: Query Harvester — for each of the 10 categories, fetch Google News RSS per keyword,
 * tag every article with the category in topic, dedupe by URL (first wins), save once at the end.
 * ~50 feeds run with concurrency 5 to avoid overloading; saveArticlesToDb is called once.
 */
export async function runFetchOnly(): Promise<number> {
  const start = Date.now();
  const source = await prisma.source.findFirst({
    where: { discovery_method: DiscoveryMethod.GOOGLE_NEWS_RSS },
  });
  if (!source) {
    logger.warn('Google News source not configured. Run scraper:seed first.');
    stepSummary('fetch', Date.now() - start, false, { saved: 0, reason: 'no_source' });
    return 0;
  }

  const limit = pLimit(FETCH_CONCURRENCY);
  const allQueries: { category: string; keyword: string }[] = [];
  for (const [category, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
    for (const keyword of keywords) {
      allQueries.push({ category, keyword });
    }
  }

  const results = await Promise.all(
    allQueries.map((q) =>
      limit(async () => {
        try {
          const batches = await fetchGoogleNewsRssOutput(
            { queries: [q.keyword] },
            { fetchFullArticle: false, concurrency: 1 }
          );
          return { category: q.category, items: flattenBatches(batches) };
        } catch (err) {
          logger.warn({ err, keyword: q.keyword, category: q.category }, 'Fetch Google News RSS error');
          return { category: q.category, items: [] as ArticleOutput[] };
        }
      })
    )
  );

  const seenUrls = new Set<string>();
  const articles: ArticleWithTopic[] = [];
  for (const { category, items } of results) {
    for (const a of items) {
      if (seenUrls.has(a.link)) continue;
      seenUrls.add(a.link);
      articles.push({ ...a, topic: category });
    }
  }

  const byCategory = Object.keys(CATEGORY_KEYWORDS).reduce(
    (acc, cat) => ({ ...acc, [cat]: articles.filter((a) => a.topic === cat).length }),
    {} as Record<string, number>
  );
  Object.entries(byCategory).forEach(([cat, n]) => console.log(`[fetch] ${cat}: ${n} items from keyword search`));

  if (articles.length === 0) {
    stepSummary('fetch', Date.now() - start, true, { saved: 0, from_rss: 0 });
    return 0;
  }

  const saved = await saveArticlesToDb(articles, source.id);
  stepSummary('fetch', Date.now() - start, true, { saved, from_rss: articles.length });
  return saved;
}

/**
 * Dedupe by url/title against DB and batch-insert new articles. Used by runFetchOnly and seed-harvest.
 * When article has .topic, it is stored in the topic column; first occurrence wins in fetch.
 */
export async function saveArticlesToDb(
  articles: ArticleWithTopic[],
  sourceId: string
): Promise<number> {
  if (articles.length === 0) return 0;
  const urls = articles.map((a) => a.link);
  const titles = articles.map((a) => a.title);
  const existing = await prisma.article.findMany({
    where: { OR: [{ url: { in: urls } }, { title: { in: titles } }] },
    select: { url: true, title: true },
  });
  type ExistingRow = (typeof existing)[number];
  const existingUrls = new Set(existing.map((e: ExistingRow) => e.url));
  const existingTitles = new Set(existing.map((e: ExistingRow) => e.title));
  const newArticles = articles.filter(
    (a) => !existingUrls.has(a.link) && !existingTitles.has(a.title)
  );
  if (newArticles.length === 0) return 0;

  const currentCount = await prisma.article.count();
  const remaining = Math.max(0, 10000 - currentCount);
  if (remaining === 0) return 0;
  const limited = newArticles.slice(0, remaining);

  const result = await prisma.article.createMany({
    data: limited.map((a) => ({
      url: a.link,
      title: a.title,
      published_at: a.pubDate ? new Date(a.pubDate) : null,
      source_id: sourceId,
      category: a.topic ?? null,
    })),
    skipDuplicates: true,
  });
  return result.count;
}

/**
 * Step 2: Generate embeddings for all articles that don't have one. Saves to DB.
 * Returns the number of articles embedded.
 */
export async function runEmbedOnly(): Promise<number> {
  const start = Date.now();
  const allArticles = await prisma.article.findMany({
    select: { id: true, title: true, embedding: true },
  });
  type Row = (typeof allArticles)[number];
  const needEmbedding = allArticles.filter((a: Row) =>
    !a.embedding ||
    (Array.isArray(a.embedding) && (a.embedding as unknown[]).length === 0)
  );

  if (needEmbedding.length === 0) {
    stepSummary('embed', Date.now() - start, true, { embedded: 0, reason: 'none_missing' });
    return 0;
  }

  logger.info({ count: needEmbedding.length }, 'Batch-generating embeddings');
  await preloadModel();
  const batchInput = needEmbedding.map((a: Row) => ({ title: a.title, content: '' }));
  const embeddings = await embedArticleBatch(batchInput);

  for (let i = 0; i < needEmbedding.length; i++) {
    const vec = embeddings[i];
    const plain: number[] = Array.isArray(vec) ? (vec as number[]) : Array.from(vec as Float32Array);
    await prisma.article.update({
      where: { id: needEmbedding[i].id },
      data: { embedding: plain },
    });
  }

  stepSummary('embed', Date.now() - start, true, { embedded: needEmbedding.length });
  return needEmbedding.length;
}

/**
 * Step 3: Clear clustering results (story_id, story_similarity_score on articles; delete all stories).
 * Use before re-running clustering for a clean slate.
 */
export async function runResetClusters(): Promise<void> {
  const start = Date.now();
  const updated = await prisma.article.updateMany({
    data: { story_id: null, story_similarity_score: null },
  });
  const deleted = await prisma.story.deleteMany({});
  stepSummary('reset-clusters', Date.now() - start, true, {
    articles_cleared: updated.count,
    stories_deleted: deleted.count,
  });
}

/**
 * Step 4: Run graph clustering (similarity + Louvain, link articles to stories).
 */
export async function runClusterOnly(): Promise<void> {
  const start = Date.now();
  try {
    await runGraphClustering();
    stepSummary('cluster', Date.now() - start, true, { success: 1 });
  } catch (err) {
    logger.error({ err }, 'Cluster step failed');
    stepSummary('cluster', Date.now() - start, false, { success: 0, error: String(err) });
    throw err;
  }
}

/**
 * Full pipeline: fetch → embed → results clear → cluster.
 * Each step is run in sequence; steps that have nothing to do no-op.
 */
export async function runAll(): Promise<void> {
  const start = Date.now();
  await runFetchOnly();
  await runEmbedOnly();
  await runResetClusters();
  await runClusterOnly();
  const totalMs = Date.now() - start;
  console.log(`[all] OK in ${(totalMs / 1000).toFixed(2)}s (full pipeline)`);
  logger.info({ step: 'all', durationMs: totalMs, success: true }, 'Full pipeline complete');
}
