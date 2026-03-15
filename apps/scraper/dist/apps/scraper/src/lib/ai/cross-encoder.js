"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.scorePairs = scorePairs;
require("dotenv/config");
// The URL of your local Python FastAPI server running the fine-tuned DictaBERT cross-encoder
const CROSS_ENCODER_URL = process.env.CROSS_ENCODER_URL || 'http://localhost:8000/score';
// Generous 120s timeout since we are processing in chunks of 64
const SCORE_TIMEOUT_MS = 120000;
async function scorePairs(pairs) {
    if (pairs.length === 0)
        return [];
    const CHUNK_SIZE = 64;
    const allScores = [];
    for (let i = 0; i < pairs.length; i += CHUNK_SIZE) {
        const chunk = pairs.slice(i, i + CHUNK_SIZE);
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), SCORE_TIMEOUT_MS);
        try {
            const response = await fetch(CROSS_ENCODER_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ pairs: chunk }),
                signal: controller.signal,
            });
            if (!response.ok) {
                throw new Error(`Server returned status ${response.status}`);
            }
            const data = (await response.json());
            allScores.push(...data.scores);
        }
        catch (err) {
            console.error(`[cross-encoder] Chunk ${i} failed:`, err);
            allScores.push(...Array(chunk.length).fill(0));
        }
        finally {
            clearTimeout(timeoutId);
        }
    }
    return allScores;
}
