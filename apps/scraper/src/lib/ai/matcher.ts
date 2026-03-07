import { type PrismaClient } from '@prisma/client';
import type { MatchResult } from '../../types';
import { getEmbedding, normalizeVector } from './embeddings';

export { getEmbedding, normalizeVector };

export const SIMILARITY_THRESHOLD = 0.85;
const STORY_LOOKBACK_HOURS = 48;

/**
 * Dot product of two normalized vectors equals cosine similarity.
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return Math.max(-1, Math.min(1, dot));
}

/**
 * Float32Array-optimized dot product for cosine similarity.
 * Maximizes CPU cache hits by using TypedArray memory layout.
 */
export function cosineSimilarityTyped(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return 0;
  const len = a.length;
  let dot = 0;
  for (let i = 0; i < len; i++) {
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
      const score = cosineSimilarity(articleEmbedding, normalizeVector(emb));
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
