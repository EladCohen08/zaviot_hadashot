/**
 * FastEmbed-based embedding engine (1024-dim).
 * Optimized for CPU: maxLength 256, batch 256. FastEmbed returns normalized vectors.
 */
import { fork } from 'child_process';
import path from 'path';
import { FlagEmbedding, EmbeddingModel } from 'fastembed';
import { buildAugmentedEmbeddingInput } from './entity-extractor';

const MAX_LENGTH = 256;
const DEFAULT_BATCH_SIZE = 256;

let modelPromise: Promise<FlagEmbedding> | null = null;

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

function getWorkerCount(): number {
  const n = parseInt(process.env.EMBEDDING_WORKERS || '1', 10);
  return Math.max(1, Math.min(n, 4));
}

/**
 * L2-normalize a vector. Used when averaging embeddings (not for FastEmbed output – it already normalizes).
 */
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

/** Ensure Prisma gets a plain number[] (Json column cannot serialize Float32Array). */
function toNumberArray(vec: number[] | Float32Array): number[] {
  return Array.isArray(vec) ? vec : Array.from(vec);
}

/**
 * Build the single string we embed. Title-only to avoid RSS/snippet noise.
 */
export function buildEmbeddingInput(title: string, _content?: string): string {
  return buildAugmentedEmbeddingInput(title);
}

/**
 * Embed a single article. Returns a normalized 1024-dim vector as plain number[] for DB storage.
 */
export async function embedArticle(title: string, content: string): Promise<number[]> {
  const input = buildEmbeddingInput(title, content || '');
  const model = await getModel();
  const vec = await model.queryEmbed(input);
  return toNumberArray(vec);
}

/**
 * Embed a batch using the main-thread model. FastEmbed already returns normalized vectors.
 */
async function embedBatchInternal(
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
      results.push(toNumberArray(vec));
    }
  }
  return results;
}

/**
 * Embed using forked child processes. Each process has its own ONNX instance (avoids thread-safety issues).
 */
async function embedArticleBatchForked(
  items: Array<{ title: string; content: string }>,
  workerCount: number
): Promise<number[][]> {
  const chunkSize = Math.ceil(items.length / workerCount);
  const chunks: Array<{ title: string; content: string }>[] = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    chunks.push(items.slice(i, i + chunkSize));
  }

  const workerScript = path.join(__dirname, 'embedding-worker-fork.ts');

  const results: number[][] = new Array(items.length);
  const childPromises = chunks.map(
    (chunk, idx) =>
      new Promise<void>((resolve, reject) => {
        const script = workerScript;
        const child = fork(script, [], {
          execArgv: ['-r', 'ts-node/register'],
          stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
        });
        child.on('message', (msg: { embeddings?: number[][]; error?: string }) => {
          if (msg.error) {
            reject(new Error(msg.error));
          } else {
            const startIdx = chunks.slice(0, idx).reduce((s, c) => s + c.length, 0);
            msg.embeddings!.forEach((emb, i) => {
              results[startIdx + i] = Array.isArray(emb) ? emb : Array.from(emb);
            });
            resolve();
          }
          child.kill();
        });
        child.on('error', reject);
        child.send({ items: chunk });
      })
  );

  await Promise.all(childPromises);
  return results;
}

/**
 * Embed multiple articles in batches. Uses forked processes when EMBEDDING_WORKERS > 1.
 */
export async function embedArticleBatch(
  items: Array<{ title: string; content: string }>,
  batchSize: number = DEFAULT_BATCH_SIZE
): Promise<number[][]> {
  if (items.length === 0) return [];

  const workerCount = getWorkerCount();
  if (workerCount > 1 && items.length >= 32) {
    return embedArticleBatchForked(items, workerCount);
  }

  const results: number[][] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const chunk = items.slice(i, i + batchSize);
    const batch = await embedBatchInternal(chunk, batchSize);
    results.push(...batch);
  }
  return results;
}

/**
 * Preload the embedding model at startup to avoid cold-start latency on first request.
 */
export async function preloadModel(): Promise<void> {
  await getModel();
}

/**
 * Single-text embedding.
 */
export async function getEmbedding(text: string): Promise<number[]> {
  return embedArticle(text, '');
}
