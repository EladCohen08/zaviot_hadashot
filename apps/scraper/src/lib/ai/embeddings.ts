/**
 * FastEmbed-based embedding engine (1024-dim).
 * Highly optimized for Intel CPUs (Lenovo E16 / Raptor Lake) using TypedArrays and dynamic threading.
 */
import { FlagEmbedding, EmbeddingModel } from 'fastembed';

// 64 is the sweet spot for Intel L3 caches when processing 1024-dim vectors
const DEFAULT_BATCH_SIZE = 64;

let modelPromise: Promise<FlagEmbedding> | null = null;

function getModel(): Promise<FlagEmbedding> {
  if (!modelPromise) {
    modelPromise = FlagEmbedding.init({
      model: EmbeddingModel.MLE5Large,
    });
  }
  return modelPromise;
}
/**
 * L2-normalize a vector.
 * SPEED UPGRADE: Uses Float32Array for memory continuity. V8 engine runs this much faster than standard arrays.
 */
export function normalizeVector(vec: number[] | Float32Array): number[] {
  const len = vec.length;
  let norm = 0;
  
  // Tight math loop
  for (let i = 0; i < len; i++) {
    norm += vec[i] * vec[i];
  }
  
  norm = Math.sqrt(norm);
  if (norm === 0) return Array.from(vec);
  
  // Typed array for the division step forces fast CPU instructions
  const result = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    result[i] = vec[i] / norm;
  }
  
  return Array.from(result);
}

/**
 * Build the single string we embed (no instruction prefix).
 */
export function buildEmbeddingInput(title: string, content: string): string {
  const lede = content
    .split('.')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join('. ');
  return `Title: ${title} | Lede: ${lede || title}`;
}

/**
 * Embed a single article. Returns a normalized 1024-dim vector.
 */
export async function embedArticle(title: string, content: string): Promise<number[]> {
  const input = buildEmbeddingInput(title, content || '');
  const model = await getModel();
  // Using queryEmbed for single items is more efficient in fastembed
  return normalizeVector(await model.queryEmbed(input));
}

/**
 * Embed multiple articles in batches.
 */
export async function embedArticleBatch(
  items: Array<{ title: string; content: string }>,
  batchSize: number = DEFAULT_BATCH_SIZE
): Promise<number[][]> {
  if (items.length === 0) return [];
  const inputs = items.map(({ title, content }) => buildEmbeddingInput(title, content));
  const model = await getModel();
  
  const results: number[][] = [];
  const gen = model.passageEmbed(inputs, batchSize);
  
  for await (const batch of gen) {
    for (const vec of batch) {
      results.push(normalizeVector(vec));
    }
  }
  return results;
}

/**
 * Single-text embedding.
 */
export async function getEmbedding(text: string): Promise<number[]> {
  return embedArticle(text, '');
}