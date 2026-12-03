import { type PrismaClient } from '@prisma/client';
import type { MatchResult } from '../../types';
import { getEmbedding } from './embeddings';

export { getEmbedding };

export const SIMILARITY_THRESHOLD = 0.85;
const STORY_LOOKBACK_HOURS = 48;

/**
 * L2-normalize a vector and return as Float32Array.
 * Use when loading embeddings from DB that may be legacy (unnormalized); ensures dot product = cosine.
 */
export function l2NormalizeToFloat32Array(arr: number[]): Float32Array {
  const n = arr.length;
  let sumSq = 0;
  for (let i = 0; i < n; i++) sumSq += arr[i] * arr[i];
  const norm = Math.sqrt(sumSq) || 1;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = arr[i] / norm;
  return out;
}

/**
 * Dot product of two L2-normalized vectors = cosine similarity.
 * Embeddings are normalized in the embed service (server.py); no normalization here.
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return Math.max(-1, Math.min(1, dot));
}

/**
 * Dot product for L2-normalized Float32Array vectors (= cosine similarity).
 * 4x loop unrolling for speed. Vectors are normalized by the embed service (server.py).
 */
export function cosineSimilarityTyped(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return 0;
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

export type { MatchResult };

/**
 * Find an existing Story from the last 48 h that matches the article title by
 * cosine similarity ≥ SIMILARITY_THRESHOLD, or create a new one.
 * Returns null on any error so the scraper keeps saving articles uninterrupted.
 */
export async function matchOrCreateStory(
  prisma: PrismaClient,
  articleId: string,
  articleTitle: string
): Promise<MatchResult | null> {
  try {
    const articleEmbedding = await getEmbedding(articleTitle);
    const since = new Date(Date.now() - STORY_LOOKBACK_HOURS * 60 * 60 * 1000);

    // Fetch all recent stories; null-embedding rows are skipped in the loop below
    const recentStories = await prisma.story.findMany({
      where: { createdAt: { gte: since } },
      select: { id: true, title: true, embedding: true }
    });

    let bestScore = 0;
    let bestStory: { id: string; title: string } | null = null;

    for (const story of recentStories) {
      const emb = story.embedding as number[] | null;
      if (!emb || !Array.isArray(emb)) continue;
      const normEmb = Array.from(l2NormalizeToFloat32Array(emb));
      const score = cosineSimilarity(articleEmbedding, normEmb);
      if (score > bestScore) {
        bestScore = score;
        bestStory = { id: story.id, title: story.title };
      }
    }

    if (bestScore >= SIMILARITY_THRESHOLD && bestStory) {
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
  } catch (_err) {
    return null;
  }
}

/** Warm the embedding model so the first request doesn't pay the load penalty. */
export async function isMatcherAvailable(): Promise<boolean> {
  try {
    await getEmbedding('warm');
    return true;
  } catch {
    return false;
  }
}
