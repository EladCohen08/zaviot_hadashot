"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SIMILARITY_THRESHOLD = exports.getEmbedding = void 0;
exports.l2NormalizeToFloat32Array = l2NormalizeToFloat32Array;
exports.cosineSimilarity = cosineSimilarity;
exports.cosineSimilarityTyped = cosineSimilarityTyped;
exports.matchOrCreateStory = matchOrCreateStory;
exports.isMatcherAvailable = isMatcherAvailable;
const embeddings_1 = require("./embeddings");
Object.defineProperty(exports, "getEmbedding", { enumerable: true, get: function () { return embeddings_1.getEmbedding; } });
exports.SIMILARITY_THRESHOLD = 0.85;
const STORY_LOOKBACK_HOURS = 48;
/**
 * L2-normalize a vector and return as Float32Array.
 * Use when loading embeddings from DB that may be legacy (unnormalized); ensures dot product = cosine.
 */
function l2NormalizeToFloat32Array(arr) {
    const n = arr.length;
    let sumSq = 0;
    for (let i = 0; i < n; i++)
        sumSq += arr[i] * arr[i];
    const norm = Math.sqrt(sumSq) || 1;
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++)
        out[i] = arr[i] / norm;
    return out;
}
/**
 * Dot product of two L2-normalized vectors = cosine similarity.
 * Embeddings are normalized in the embed service (server.py); no normalization here.
 */
function cosineSimilarity(a, b) {
    if (a.length !== b.length)
        return 0;
    let dot = 0;
    for (let i = 0; i < a.length; i++)
        dot += a[i] * b[i];
    return Math.max(-1, Math.min(1, dot));
}
/**
 * Dot product for L2-normalized Float32Array vectors (= cosine similarity).
 * 4x loop unrolling for speed. Vectors are normalized by the embed service (server.py).
 */
function cosineSimilarityTyped(a, b) {
    if (a.length !== b.length)
        return 0;
    const len = a.length;
    let dot = 0;
    let i = 0;
    for (; i + 3 < len; i += 4) {
        dot += a[i] * b[i] + a[i + 1] * b[i + 1] + a[i + 2] * b[i + 2] + a[i + 3] * b[i + 3];
    }
    for (; i < len; i++) {
        dot += a[i] * b[i];
    }
    return Math.max(-1, Math.min(1, dot));
}
/**
 * Find an existing Story from the last 48 h that matches the article title by
 * cosine similarity ≥ SIMILARITY_THRESHOLD, or create a new one.
 * Returns null on any error so the scraper keeps saving articles uninterrupted.
 */
async function matchOrCreateStory(prisma, articleId, articleTitle) {
    try {
        const articleEmbedding = await (0, embeddings_1.getEmbedding)(articleTitle);
        const since = new Date(Date.now() - STORY_LOOKBACK_HOURS * 60 * 60 * 1000);
        // Fetch all recent stories; null-embedding rows are skipped in the loop below
        const recentStories = await prisma.story.findMany({
            where: { createdAt: { gte: since } },
            select: { id: true, title: true, embedding: true }
        });
        let bestScore = 0;
        let bestStory = null;
        for (const story of recentStories) {
            const emb = story.embedding;
            if (!emb || !Array.isArray(emb))
                continue;
            const normEmb = Array.from(l2NormalizeToFloat32Array(emb));
            const score = cosineSimilarity(articleEmbedding, normEmb);
            if (score > bestScore) {
                bestScore = score;
                bestStory = { id: story.id, title: story.title };
            }
        }
        if (bestScore >= exports.SIMILARITY_THRESHOLD && bestStory) {
            await prisma.article.update({
                where: { id: articleId },
                data: {
                    story_id: bestStory.id,
                    story_similarity_score: Math.round(bestScore * 100) / 100
                }
            });
            return {
                storyId: bestStory.id,
                score: Math.round(bestScore * 100) / 100,
                isNewStory: false
            };
        }
        // No match → create a new Story; omit optional Json fields (stored as SQL NULL)
        const story = await prisma.story.create({
            data: {
                title: articleTitle,
                embedding: articleEmbedding
            }
        });
        await prisma.article.update({
            where: { id: articleId },
            data: { story_id: story.id, story_similarity_score: 1 }
        });
        return { storyId: story.id, score: 1, isNewStory: true };
    }
    catch (_err) {
        return null;
    }
}
/** Warm the embedding model so the first request doesn't pay the load penalty. */
async function isMatcherAvailable() {
    try {
        await (0, embeddings_1.getEmbedding)('warm');
        return true;
    }
    catch {
        return false;
    }
}
