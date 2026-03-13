// ── Clustering tunables ─────────────────────────────────────────────────────
// Edit these to tune clustering behavior without touching logic code.

// ── Stage 1: Pre-filter (BGE cosine, cheap) ─────────────────────────────────
// Pairs below BGE_CANDIDATE_THRESHOLD never reach DictaBERT.
// Set low (0.5) to catch ambiguous pairs — DictaBERT makes the real call.
export const BGE_CANDIDATE_THRESHOLD    = 0.70; // min BGE sim to build a candidate pair
export const BGE_TIME_DECAY_FACTOR      = 0.002; // rankingScore = bgeScore - (hoursApart * BGE_TIME_DECAY_FACTOR)
export const CANDIDATE_MAX_HOURS_APART  = 48;    // pairs further apart in time are skipped
export const TOP_K                      = 12;    // static top-K neighbors per article (after ranking)

// ── Stage 2: Near-duplicate filter (within same source only) ─────────────────
// Drops redundant articles from the same outlet before graph build.
// Uses TITLE similarity only (not BGE) so we keep same-topic articles with different wording.
// Only drop when titles are nearly identical text (normalized eq or word Jaccard ≥ NEAR_DUP_TITLE_JACCARD).
export const NEAR_DUP_TITLE_JACCARD     = 0.95;  // min word-overlap to consider same headline (0.95 = nearly identical)

// ── Stage 3: DictaBERT cross-encoder (expensive, accurate) ───────────────────
// Pairs with BGE sim > BGE_SKIP_CROSS_ABOVE skip the cross-encoder (we use BGE score).
// Raise BGE_SKIP_CROSS_ABOVE (e.g. 0.90) to send FEWER pairs to the cross-encoder.
export const BGE_SKIP_CROSS_ABOVE       = 1.01;  // BGE sim above this → skip cross-encoder, use BGE score
// Score returned is 0–1. Required score is time-scaled over STORY_LOOKBACK_HOURS:
// requiredScore(hoursApart) = BASE_THRESHOLD + ((MAX_THRESHOLD - BASE_THRESHOLD) * min(1, hoursApart / STORY_LOOKBACK_HOURS))
export const BASE_THRESHOLD             = 0.90;  // min cross-encoder score required at t=0h
export const MAX_THRESHOLD              = 0.95;  // min cross-encoder score required at t=STORY_LOOKBACK_HOURS

// ── Stage 5: Louvain community detection ─────────────────────────────────────
export const LOUVAIN_RESOLUTION         = 1.2;   // higher = smaller/tighter communities
export const MAX_COMMUNITY_SIZE         = 15;    // keep top N articles per story by similarity

// ── Stage 6: Story ID stability (across iterations) ──────────────────────────
// After clustering, new community centroids are matched against existing story centroids.
// If centroid cosine ≥ STORY_CENTROID_REUSE, the existing story ID is reused (no new ID created).
export const STORY_CENTROID_REUSE       = 0.85;  // lower = more reuse, higher = stricter matching

// ── Fetch window ─────────────────────────────────────────────────────────────
export const ARTICLE_LOOKBACK_HOURS     = 24;    // how far back to fetch unclustered articles
export const STORY_LOOKBACK_HOURS       = 48;    // how far back to fetch existing stories as anchors