/**
 * Forked process for parallel embedding. Run via: node -r ts-node/register embedding-worker-fork.ts
 * Receives { items } via IPC, calls Python embed service, sends { embeddings } back.
 */
const EMBED_SERVICE_URL = process.env.EMBED_SERVICE_URL ?? 'http://localhost:8000';
const BATCH_SIZE = 64;

function toEmbeddingText(title: string, content: string | null): string {
  const c = content?.trim();
  return c ? `${title}\n${c}` : title;
}

async function postEmbedBatch(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const res = await fetch(`${EMBED_SERVICE_URL}/embed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ texts }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Embed service error ${res.status}: ${errText}`);
  }
  const data = (await res.json()) as { embeddings: number[][] };
  return data.embeddings ?? [];
}

process.on('message', async (msg: { items: Array<{ title: string; content?: string | null }> }) => {
  try {
    const items = msg.items ?? [];
    const results: number[][] = [];
    for (let i = 0; i < items.length; i += BATCH_SIZE) {
      const chunk = items.slice(i, i + BATCH_SIZE);
      const texts = chunk.map(({ title, content }) => toEmbeddingText(title, content ?? null));
      const embeddings = await postEmbedBatch(texts);
      results.push(...embeddings);
    }
    process.send!({ embeddings: results });
  } catch (err) {
    process.send!({ error: String(err) });
  }
  process.exit(0);
});
