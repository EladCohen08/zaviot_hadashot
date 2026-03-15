"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.twoStageScore = twoStageScore;
/**
 * Two-stage scoring gate: use BGE-M3 similarity to decide when to call
 * the cross-encoder (DictaBERT), making clustering efficient.
 */
const cross_encoder_1 = require("./cross-encoder");
const cluster_config_1 = require("./cluster-config");
/**
 * Returns one score per input pair. Uses bgeSim to gate cross-encoder calls:
 * - <0.50: embedding distance is so large these cannot be the same story → 0
 * - >BGE_SKIP_CROSS_ABOVE: trust BGE without cross-encoder → bgeSim
 * - 0.50–BGE_SKIP_CROSS_ABOVE: call DictaBERT cross-encoder
 * To send FEWER pairs to the cross-encoder: raise BGE_SKIP_CROSS_ABOVE in cluster-config (e.g. 0.90).
 */
async function twoStageScore(pairs) {
    const results = new Array(pairs.length);
    const uncertainIndices = [];
    const uncertainPairs = [];
    for (let i = 0; i < pairs.length; i++) {
        const { titleA, titleB, bgeSim } = pairs[i];
        if (bgeSim < 0.5) {
            results[i] = 0;
        }
        else if (bgeSim >= cluster_config_1.BGE_SKIP_CROSS_ABOVE) {
            results[i] = bgeSim;
        }
        else {
            uncertainIndices.push(i);
            uncertainPairs.push([titleA, titleB]);
        }
    }
    if (uncertainPairs.length > 0) {
        const scores = await (0, cross_encoder_1.scorePairs)(uncertainPairs);
        for (let j = 0; j < uncertainIndices.length; j++) {
            results[uncertainIndices[j]] = scores[j] ?? 0;
        }
    }
    return results;
}
