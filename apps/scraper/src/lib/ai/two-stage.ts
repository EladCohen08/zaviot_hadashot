/**
 * Two-stage scoring gate: use BGE-M3 similarity to decide when to call
 * the cross-encoder (DictaBERT), making clustering efficient.
 */
import { scorePairs } from './cross-encoder';
import { BGE_SKIP_CROSS_ABOVE } from './cluster-config';

export interface TwoStagePair {
  titleA: string;
  titleB: string;
  bgeSim: number; // cosine similarity from bge-m3 embeddings, already computed
}

/**
 * Returns one score per input pair. Uses bgeSim to gate cross-encoder calls:
 * - <0.50: embedding distance is so large these cannot be the same story → 0
 * - >BGE_SKIP_CROSS_ABOVE: trust BGE without cross-encoder → bgeSim
 * - 0.50–BGE_SKIP_CROSS_ABOVE: call DictaBERT cross-encoder
 * To send FEWER pairs to the cross-encoder: raise BGE_SKIP_CROSS_ABOVE in cluster-config (e.g. 0.90).
 */
export async function twoStageScore(
  pairs: TwoStagePair[]
): Promise<number[]> {
  const results: number[] = new Array(pairs.length);
  const uncertainIndices: number[] = [];
  const uncertainPairs: [string, string][] = [];

  for (let i = 0; i < pairs.length; i++) {
    const { titleA, titleB, bgeSim } = pairs[i];
    if (bgeSim < 0.5) {
      results[i] = 0;
    } else if (bgeSim >= BGE_SKIP_CROSS_ABOVE) {
      results[i] = bgeSim;
    } else {
      uncertainIndices.push(i);
      uncertainPairs.push([titleA, titleB]);
    }
  }

  if (uncertainPairs.length > 0) {
    const scores = await scorePairs(uncertainPairs);
    for (let j = 0; j < uncertainIndices.length; j++) {
      results[uncertainIndices[j]] = scores[j] ?? 0;
    }
  }

  return results;
}
