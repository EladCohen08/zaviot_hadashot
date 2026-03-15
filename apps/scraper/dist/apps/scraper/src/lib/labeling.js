"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.toLabelingPair = toLabelingPair;
exports.pairsForLabeling = pairsForLabeling;
exports.runLabelingPhase = runLabelingPhase;
/**
 * Labeling phase for Gold Set: anti-cheating guard.
 * The model must receive ONLY title_a and title_b — no timestamps, URLs, or other metadata.
 */
const src_1 = require("../../../../packages/db/src");
const logger_1 = require("./logger");
/**
 * Build a payload for the AI from two article titles. Use this for every pair sent to the model.
 * Guarantees the model only sees title_a and title_b (no timestamps).
 */
function toLabelingPair(titleA, titleB) {
    return { title_a: titleA, title_b: titleB };
}
/**
 * Convert article pairs (e.g. from DB) into the strict LabelingPair shape for the AI.
 * Call this before sending any pair to the model in the Labeling phase.
 */
function pairsForLabeling(items) {
    return items.map((p) => {
        const a = 'title_a' in p ? p.title_a : p.titleA;
        const b = 'title_b' in p ? p.title_b : p.titleB;
        return toLabelingPair(a, b);
    });
}
const LABELING_SAMPLE_SIZE = 500;
/**
 * Run the Labeling phase: load articles, build pairs, and pass only LabelingPair (title_a, title_b)
 * to the model. Timestamps and other fields are never sent — anti-cheating guard.
 */
async function runLabelingPhase() {
    const articles = await src_1.prisma.article.findMany({
        take: LABELING_SAMPLE_SIZE * 2,
        orderBy: { published_at: 'desc' },
        select: { id: true, title: true },
    });
    if (articles.length < 2) {
        logger_1.logger.warn('Not enough articles for labeling; run seed-harvest or fetch first.');
        return;
    }
    const pairs = [];
    const step = Math.max(1, Math.floor(articles.length / LABELING_SAMPLE_SIZE));
    for (let i = 0; i < articles.length && pairs.length < LABELING_SAMPLE_SIZE; i += step) {
        for (let j = i + 1; j < articles.length && pairs.length < LABELING_SAMPLE_SIZE; j += step) {
            pairs.push(toLabelingPair(articles[i].title, articles[j].title));
        }
    }
    logger_1.logger.info({ pairs: pairs.length }, 'Labeling pairs prepared (title_a, title_b only — no timestamps)');
    // When you integrate the LLM, send only `pairs` (LabelingPair[]) — never pass published_at, url, etc.
}
