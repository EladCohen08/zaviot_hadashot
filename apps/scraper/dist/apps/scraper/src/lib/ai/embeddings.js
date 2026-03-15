"use strict";
/**
 * Embedding client: calls the Python FastAPI microservice at EMBED_SERVICE_URL/embed.
 * Embeddings are L2-normalized in server.py before return, so dot product = cosine similarity.
 * No normalization is done here — single source of truth is the embed service.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.embedArticleBatch = embedArticleBatch;
exports.preloadModel = preloadModel;
exports.embedArticle = embedArticle;
exports.getEmbedding = getEmbedding;
const EMBED_SERVICE_URL = process.env.EMBED_SERVICE_URL ?? 'http://localhost:8000';
const DEFAULT_BATCH_SIZE = 64; // 50–100 to avoid timeouts
/** Build a single text for embedding: title only if content is null/empty, else title + content. */
function toEmbeddingText(title, content) {
    const c = content?.trim();
    return c ? `${title}\n${c}` : title;
}
/**
 * POST a batch of texts to the Python /embed endpoint.
 * Server expects { texts: string[] } and returns { embeddings: number[][] }.
 */
async function postEmbedBatch(texts) {
    if (texts.length === 0)
        return [];
    const res = await fetch(`${EMBED_SERVICE_URL}/embed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ texts }),
    });
    if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Embed service error ${res.status}: ${errText}`);
    }
    const data = (await res.json());
    return data.embeddings ?? [];
}
/**
 * Embed multiple articles in batches of 50–100 to avoid timeouts.
 * Accepts { title, content } with content optional; if content is null or empty, only title is sent.
 */
async function embedArticleBatch(items, batchSize = DEFAULT_BATCH_SIZE) {
    if (items.length === 0)
        return [];
    const clampedBatch = Math.min(100, Math.max(50, batchSize));
    const results = [];
    for (let i = 0; i < items.length; i += clampedBatch) {
        const chunk = items.slice(i, i + clampedBatch);
        const texts = chunk.map(({ title, content }) => toEmbeddingText(title, content));
        const embeddings = await postEmbedBatch(texts);
        results.push(...embeddings);
    }
    return results;
}
/** Optional warmup: check that the embed service is up. */
async function preloadModel() {
    try {
        const res = await fetch(`${EMBED_SERVICE_URL}/health`);
        if (!res.ok)
            throw new Error(`Health check failed: ${res.status}`);
    }
    catch (err) {
        console.warn('[embeddings] Embed service not reachable:', err.message);
    }
}
async function embedArticle(title, content) {
    const batch = await embedArticleBatch([{ title, content }]);
    return batch[0] ?? [];
}
async function getEmbedding(text) {
    return embedArticle(text, null);
}
