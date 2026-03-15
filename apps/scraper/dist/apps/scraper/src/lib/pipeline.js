"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.runFetchOnly = runFetchOnly;
exports.saveArticlesToDb = saveArticlesToDb;
exports.runEmbedOnly = runEmbedOnly;
exports.runResetClusters = runResetClusters;
exports.runCleanEdgeCache = runCleanEdgeCache;
exports.runResetRecentClusters = runResetRecentClusters;
exports.runClusterOnly = runClusterOnly;
exports.runSummarizeOnly = runSummarizeOnly;
exports.runAll = runAll;
/**
 * Scraper pipeline steps. Each function can be run alone or as part of runAll().
 * For high-scale fetch, set DATABASE_URL with: ...&connection_limit=20&pool_timeout=20
 */
require("dotenv/config");
const p_limit_1 = __importDefault(require("p-limit"));
const src_1 = require("../../../../packages/db/src");
const logger_1 = require("./logger");
const live_collect_1 = require("../live-collect");
const embeddings_1 = require("./ai/embeddings");
const graph_cluster_1 = require("./ai/graph-cluster");
const summarize_1 = require("./ai/summarize");
/** 10 categories × anchor keywords for laser-focused Google News search. First occurrence of a URL wins that topic. */
const CATEGORY_KEYWORDS = {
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
/** Log and print a one-line summary when a step finishes. */
function stepSummary(step, durationMs, success, extra) {
    const parts = Object.entries(extra).map(([k, v]) => `${k}=${v}`);
    const line = `[${step}] ${success ? 'OK' : 'FAIL'} in ${(durationMs / 1000).toFixed(2)}s | ${parts.join(' | ')}`;
    console.log(line);
    logger_1.logger.info({ step, durationMs, success, ...extra }, 'Step complete');
}
const FETCH_CONCURRENCY = 5;
/**
 * Step 1: Query Harvester — for each of the 10 categories, fetch Google News RSS per keyword,
 * tag every article with the category in topic, dedupe by URL (first wins), save once at the end.
 * ~50 feeds run with concurrency 5 to avoid overloading; saveArticlesToDb is called once.
 */
async function runFetchOnly() {
    const start = Date.now();
    const saved = await (0, live_collect_1.runLiveCollect)();
    stepSummary('fetch', Date.now() - start, true, { saved });
    return saved;
}
/**
 * Dedupe by url/title against DB and batch-insert new articles. Used by runFetchOnly and seed-harvest.
 * When article has .topic, it is stored in the topic column; first occurrence wins in fetch.
 */
async function saveArticlesToDb(articles, sourceId) {
    if (articles.length === 0)
        return 0;
    const urls = articles.map((a) => a.link);
    const titles = articles.map((a) => a.title);
    const since3days = new Date(Date.now() - 72 * 3600000);
    const existing = await src_1.prisma.article.findMany({
        where: {
            OR: [{ url: { in: urls } }, { title: { in: titles } }],
            published_at: { gte: since3days },
        },
        select: { url: true, title: true },
    });
    const existingUrls = new Set(existing.map((e) => e.url));
    const existingTitles = new Set(existing.map((e) => e.title));
    const newArticles = articles.filter((a) => !existingUrls.has(a.link) && !existingTitles.has(a.title));
    if (newArticles.length === 0)
        return 0;
    const result = await src_1.prisma.article.createMany({
        data: newArticles.map((a) => ({
            url: a.link,
            title: a.title,
            published_at: a.pubDate ? new Date(a.pubDate) : new Date(),
            source_id: sourceId,
            category: a.topic ?? null,
            top_image_url: a.imageUrl ?? null,
        })),
        skipDuplicates: true,
    });
    return result.count;
}
const TRASH_EMBED_REGEX = /הורוסקופ|מזל\s+(טלה|שור|תאומים|סרטן|אריה|בתולה|מאזניים|עקרב|קשת|גדי|דלי|דגים)\s*[-–|:]|הגרלת\s+הלוטו|טוטו.*תוצאות|לוח\s+אסטרולוגי|תוצאות\s+הגרלה/;
async function writeEmbeddingsToDb(chunk, embeddings, limit) {
    await Promise.all(chunk.map((a, idx) => limit(() => {
        const vec = embeddings[idx];
        const plain = Array.isArray(vec) ? vec : Array.from(vec);
        return src_1.prisma.article.update({
            where: { id: a.id },
            data: { embedding: plain },
        });
    })));
}
/**
 * Step 2: Generate embeddings for all articles that don't have one. Saves to DB.
 * Returns the number of articles embedded.
 */
async function runEmbedOnly() {
    const start = Date.now();
    const since48h = new Date(Date.now() - 48 * 3600000);
    const needEmbedding = await src_1.prisma.article.findMany({
        where: {
            embedding: { equals: src_1.Prisma.DbNull },
            published_at: { gte: since48h },
        },
        select: { id: true, title: true },
        orderBy: { published_at: 'desc' },
        take: 500,
    });
    if (needEmbedding.length === 0) {
        stepSummary('embed', Date.now() - start, true, { embedded: 0, reason: 'none_missing' });
        return 0;
    }
    const toEmbed = needEmbedding.filter((a) => !TRASH_EMBED_REGEX.test(a.title));
    const skippedCount = needEmbedding.length - toEmbed.length;
    if (skippedCount > 0) {
        console.log(`[embed] Skipped ${skippedCount} trash articles (no embedding needed)`);
    }
    if (toEmbed.length === 0) {
        const duration = ((Date.now() - start) / 1000).toFixed(1);
        console.log(`[embed] Done in ${duration}s | embedded=0 | skipped=${skippedCount}`);
        stepSummary('embed', Date.now() - start, true, { embedded: 0, skipped: skippedCount });
        return 0;
    }
    await (0, embeddings_1.preloadModel)();
    const EMBED_BATCH = parseInt(process.env.EMBED_BATCH || '128', 10);
    const DB_CONCURRENCY = 20;
    const limit = (0, p_limit_1.default)(DB_CONCURRENCY);
    let totalEmbedded = 0;
    const total = toEmbed.length;
    let dbWritePromise = Promise.resolve();
    for (let i = 0; i < total; i += EMBED_BATCH) {
        const chunk = toEmbed.slice(i, i + EMBED_BATCH);
        const embeddings = await (0, embeddings_1.embedArticleBatch)(chunk.map((a) => ({ title: a.title, content: '' })), EMBED_BATCH);
        const previousWrite = dbWritePromise;
        dbWritePromise = writeEmbeddingsToDb(chunk, embeddings, limit);
        await previousWrite;
        totalEmbedded += chunk.length;
        process.stdout.write(`\r[embed] ${totalEmbedded}/${total} articles embedded`);
    }
    await dbWritePromise;
    process.stdout.write('\n');
    const duration = ((Date.now() - start) / 1000).toFixed(1);
    console.log(`[embed] Done in ${duration}s | embedded=${totalEmbedded} | skipped=${skippedCount}`);
    stepSummary('embed', Date.now() - start, true, { embedded: totalEmbedded, skipped: skippedCount });
    return totalEmbedded;
}
/**
 * Step 3: Clear clustering results (story_id, story_similarity_score on articles; delete all stories).
 * Use before re-running clustering for a clean slate.
 */
async function runResetClusters() {
    const start = Date.now();
    const updated = await src_1.prisma.article.updateMany({
        data: { story_id: null, story_similarity_score: null },
    });
    const deleted = await src_1.prisma.story.deleteMany({});
    stepSummary('reset-clusters', Date.now() - start, true, {
        articles_cleared: updated.count,
        stories_deleted: deleted.count,
    });
}
/**
 * Delete ArticleEdge rows older than 48 hours. Call at the start of each watch iteration.
 */
async function runCleanEdgeCache() {
    const cutoff = new Date(Date.now() - 48 * 3600000);
    const result = await src_1.prisma.articleEdge.deleteMany({
        where: { scoredAt: { lt: cutoff } },
    });
    if (result.count > 0) {
        console.log(`[pipeline] Cleaned ${result.count} stale edges from cache`);
    }
}
/**
 * Rolling window reset: only clears story_id on articles from the last 48h.
 * Used by the watch loop — cheaper than a full reset, ensures recent articles
 * always get re-evaluated against the latest story graph each iteration.
 * Does NOT delete stories — existing stories remain as anchors.
 */
async function runResetRecentClusters() {
    const start = Date.now();
    const since48h = new Date(Date.now() - 48 * 3600000);
    const updated = await src_1.prisma.article.updateMany({
        where: { published_at: { gte: since48h } },
        data: { story_id: null, story_similarity_score: null },
    });
    stepSummary('reset-recent-clusters', Date.now() - start, true, {
        articles_cleared: updated.count,
    });
}
/**
 * Step 4: Run graph clustering (similarity + Louvain, link articles to stories).
 */
async function runClusterOnly() {
    const start = Date.now();
    try {
        await (0, graph_cluster_1.runGraphClustering)();
        stepSummary('cluster', Date.now() - start, true, { success: 1 });
    }
    catch (err) {
        logger_1.logger.error({ err }, 'Cluster step failed');
        stepSummary('cluster', Date.now() - start, false, { success: 0, error: String(err) });
        throw err;
    }
}
/**
 * Step 5: Summarize stories that have no summary (Ollama, Hebrew). Non-blocking for article collection.
 * Runs after cluster; failures are logged and skipped (story stays null for retry next iteration).
 */
async function runSummarizeOnly() {
    return (0, summarize_1.runSummarizeOnly)();
}
/**
 * Full pipeline: fetch → embed → results clear → cluster → summarize.
 * Each step is run in sequence; summary runs after cluster and does not block article collection.
 */
async function runAll() {
    const start = Date.now();
    await runFetchOnly();
    await runEmbedOnly();
    await runClusterOnly();
    await (0, summarize_1.runSummarizeOnly)();
    const totalMs = Date.now() - start;
    console.log(`[all] OK in ${(totalMs / 1000).toFixed(2)}s (full pipeline)`);
    logger_1.logger.info({ step: 'all', durationMs: totalMs, success: true }, 'Full pipeline complete');
}
