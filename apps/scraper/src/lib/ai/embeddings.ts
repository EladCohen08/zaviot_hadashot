/**
 * FastEmbed-based embedding engine (1024-dim).
 * Optimized for CPU: Uses native ONNX multithreading.
 */
import { FlagEmbedding, EmbeddingModel } from 'fastembed';
import { buildAugmentedEmbeddingInput } from './entity-extractor';

const MAX_LENGTH = 256;
const BATCH_SIZE = 128; // Lowered slightly for smoother RAM usage

let modelPromise: Promise<FlagEmbedding> | null = null;

// Initialize the model ONCE and keep it in memory
function getModel(): Promise<FlagEmbedding> {
  if (!modelPromise) {
    modelPromise = FlagEmbedding.init({
      model: EmbeddingModel.MLE5Large,
      maxLength: MAX_LENGTH,
      showDownloadProgress: false,
    });
  }
  return modelPromise;
}

export function normalizeVector(vec: number[] | Float32Array): number[] {
  const len = vec.length;
  let norm = 0;
  for (let i = 0; i < len; i++) {
    norm += vec[i] * vec[i];
  }
  norm = Math.sqrt(norm);
  if (norm === 0) return Array.from(vec);
  const result = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    result[i] = vec[i] / norm;
  }
  return Array.from(result);
}

function toNumberArray(vec: number[] | Float32Array): number[] {
  return Array.isArray(vec) ? vec : Array.from(vec);
}

export function buildEmbeddingInput(title: string, _content?: string): string {
  return buildAugmentedEmbeddingInput(title);
}

export async function embedArticle(title: string, content: string): Promise<number[]> {
  const input = buildEmbeddingInput(title, content || '');
  const model = await getModel();
  const vec = await model.queryEmbed(input);
  return toNumberArray(vec);
}

/**
 * Embed multiple articles in batches using native ONNX multithreading.
 */
export async function embedArticleBatch(
  items: Array<{ title: string; content: string }>,
  batchSize: number = BATCH_SIZE
): Promise<number[][]> {
  if (items.length === 0) return [];
  
  const inputs = items.map(({ title, content }) => buildEmbeddingInput(title, content));
  const model = await getModel();
  const results: number[][] = [];
  
  // FastEmbed handles the chunking internally and uses all CPU cores
  const gen = model.passageEmbed(inputs, batchSize);
  for await (const batch of gen) {
    for (const vec of batch) {
      results.push(toNumberArray(vec));
    }
  }
  return results;
}

export async function preloadModel(): Promise<void> {
  await getModel();
}

export async function getEmbedding(text: string): Promise<number[]> {
  return embedArticle(text, '');
}