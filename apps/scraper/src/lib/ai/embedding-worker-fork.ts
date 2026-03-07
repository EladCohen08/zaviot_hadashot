/**
 * Forked process for parallel embedding. Run via: node -r ts-node/register embedding-worker-fork.ts
 * Receives { items } via IPC, embeds, sends { embeddings } back.
 */
import { FlagEmbedding, EmbeddingModel } from 'fastembed';

const MAX_LENGTH = 256;
const BATCH_SIZE = 256;

function buildEmbeddingInput(title: string): string {
  return `Title: ${title}`;
}

process.on('message', async (msg: { items: Array<{ title: string; content: string }> }) => {
  try {
    const model = await FlagEmbedding.init({
      model: EmbeddingModel.MLE5Large,
      maxLength: MAX_LENGTH,
      showDownloadProgress: false,
    });
    const inputs = msg.items.map(({ title }) => buildEmbeddingInput(title));
    const results: number[][] = [];
    const gen = model.passageEmbed(inputs, BATCH_SIZE);
    for await (const batch of gen) {
      for (const vec of batch) {
        results.push(Array.isArray(vec) ? vec : Array.from(vec));
      }
    }
    process.send!({ embeddings: results });
  } catch (err) {
    process.send!({ error: String(err) });
  }
  process.exit(0);
});
