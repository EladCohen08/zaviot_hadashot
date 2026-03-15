"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * Forked process for parallel embedding. Run via: node -r ts-node/register embedding-worker-fork.ts
 * Receives { items } via IPC, embeds, sends { embeddings } back.
 */
const fastembed_1 = require("fastembed");
const MAX_LENGTH = 256;
const BATCH_SIZE = 256;
function buildEmbeddingInput(title) {
    return `Title: ${title}`;
}
process.on('message', async (msg) => {
    try {
        const model = await fastembed_1.FlagEmbedding.init({
            model: fastembed_1.EmbeddingModel.MLE5Large,
            maxLength: MAX_LENGTH,
            showDownloadProgress: false,
        });
        const inputs = msg.items.map(({ title }) => buildEmbeddingInput(title));
        const results = [];
        const gen = model.passageEmbed(inputs, BATCH_SIZE);
        for await (const batch of gen) {
            for (const vec of batch) {
                results.push(Array.isArray(vec) ? vec : Array.from(vec));
            }
        }
        process.send({ embeddings: results });
    }
    catch (err) {
        process.send({ error: String(err) });
    }
    process.exit(0);
});
