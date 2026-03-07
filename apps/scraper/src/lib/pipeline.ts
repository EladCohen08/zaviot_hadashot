/**
 * Scraper pipeline steps. Each function can be run alone or as part of runAll().
 */
import 'dotenv/config';
import { prisma, DiscoveryMethod } from '../../../../packages/db/src';
import { logger } from './logger';
import {
  fetchGoogleNewsRssOutput,
  flattenBatches,
  type GoogleNewsRssInput,
} from './scrapers/google-news-rss';
import type { ArticleOutput } from '../types';
import { embedArticleBatch, preloadModel } from './ai/embeddings';
import { runGraphClustering } from './ai/graph-cluster';

export function parseList(envValue: string | undefined): string[] {
  if (!envValue?.trim()) return [];
  return envValue.split(',').map((s) => s.trim()).filter(Boolean);
}

function getRssInput(): GoogleNewsRssInput | undefined {
  const sites = parseList(process.env.GOOGLE_NEWS_SITES);
  const queries = parseList(process.env.GOOGLE_NEWS_QUERIES);
  return sites.length > 0 || queries.length > 0 ? { sites, queries } : undefined;
}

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

/**
 * Step 1: Fetch from Google News RSS, dedupe (by url/title), save articles to DB. No embeddings.
 * Returns the number of articles saved.
 */
export async function runFetchOnly(): Promise<number> {
  const start = Date.now();
  const googleNewsSource = await prisma.source.findFirst({
    where: { discovery_method: DiscoveryMethod.GOOGLE_NEWS_RSS },
  });
  if (!googleNewsSource) {
    logger.warn('Google News source not configured. Run scraper:seed first.');
    stepSummary('fetch', Date.now() - start, false, { saved: 0, reason: 'no_source' });
    return 0;
  }

  const rssInput = getRssInput();
  const batches = await fetchGoogleNewsRssOutput(rssInput, {
    fetchFullArticle: false,
    concurrency: 1,
  });

  const articles = flattenBatches(batches);
  if (articles.length === 0) {
    stepSummary('fetch', Date.now() - start, true, { saved: 0, from_rss: 0 });
    return 0;
  }

  const saved = await saveArticlesToDb(articles, googleNewsSource.id);
  stepSummary('fetch', Date.now() - start, true, {
    saved,
    from_rss: articles.length,
  });
  return saved;
}

/**
 * Dedupe by url/title against DB and batch-insert new articles. Used by runFetchOnly and seed-harvest.
 */
export async function saveArticlesToDb(
  articles: ArticleOutput[],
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
  const result = await prisma.article.createMany({
    data: newArticles.map((a) => ({
      url: a.link,
      title: a.title,
      content_plain: '',
      published_at: a.pubDate ? new Date(a.pubDate) : null,
      source_id: sourceId,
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
    select: { id: true, title: true, content_plain: true, embedding: true },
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
  const batchInput = needEmbedding.map((a: Row) => ({ title: a.title, content: a.content_plain ?? '' }));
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
