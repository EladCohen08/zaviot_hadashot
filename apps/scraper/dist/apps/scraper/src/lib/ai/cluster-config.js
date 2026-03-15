"use strict";
// ── Clustering tunables ─────────────────────────────────────────────────────
// Edit these to tune clustering behavior without touching logic code.
Object.defineProperty(exports, "__esModule", { value: true });
exports.STORY_LOOKBACK_HOURS = exports.ARTICLE_LOOKBACK_HOURS = exports.STORY_CENTROID_REUSE = exports.STORY_MATCH_THRESHOLD = exports.STORY_MATCH_TOP_CANDIDATES = exports.STORY_CENTROID_CANDIDATE = exports.MAX_COMMUNITY_SIZE = exports.CPM_RESOLUTION = exports.MAX_THRESHOLD = exports.BASE_THRESHOLD = exports.BGE_SKIP_CROSS_ABOVE = exports.NEAR_DUP_FAST_PATH_JACCARD = exports.NEAR_DUP_TITLE_JACCARD = exports.TOP_K = exports.CANDIDATE_MAX_HOURS_APART = exports.BGE_TIME_DECAY_FACTOR = exports.BGE_CANDIDATE_THRESHOLD = void 0;
// ── Stage 1: Pre-filter (BGE cosine, cheap) ─────────────────────────────────
// After distillation, bi-encoder is much better — lower threshold catches more
// real matches that the old embedder was missing.
exports.BGE_CANDIDATE_THRESHOLD = 0.20; // was 0.70 — wider net, better recall
exports.BGE_TIME_DECAY_FACTOR = 0.002; // rankingScore = bgeScore - (hoursApart * BGE_TIME_DECAY_FACTOR)
exports.CANDIDATE_MAX_HOURS_APART = 48; // pairs further apart in time are skipped entirely
exports.TOP_K = 15; // was 12 — more candidates to compensate for reciprocity filter
// ── Stage 2: Near-duplicate filter (within same source only) ─────────────────
// Drops redundant articles from the same outlet before graph build.
// Uses TITLE word Jaccard only — keeps same-topic articles with different wording.
exports.NEAR_DUP_TITLE_JACCARD = 0.95; // min word-overlap to consider same headline (within source)
// Cross-source near-dup fast path: if two titles are nearly identical, skip cross-encoder.
// Set to 1.01 to disable (always cross-encode). Lower to 0.90 if scoring is a bottleneck.
exports.NEAR_DUP_FAST_PATH_JACCARD = 1.01; // disabled by default
// ── Stage 3: DictaBERT cross-encoder ─────────────────────────────────────────
// BGE_SKIP_CROSS_ABOVE: always cross-encode (1.01 = disabled).
// Mixing BGE score and cross-encoder score in the same graph is wrong.
exports.BGE_SKIP_CROSS_ABOVE = 1.01;
// Time-scaled required score:
// requiredScore(h) = BASE_THRESHOLD + (MAX_THRESHOLD - BASE_THRESHOLD) * min(1, h / STORY_LOOKBACK_HOURS)
// Lowered from 0.90/0.95 — reciprocity + Leiden CPM now handle precision.
exports.BASE_THRESHOLD = 0.82; // was 0.90
exports.MAX_THRESHOLD = 0.88; // was 0.95
// ── Stage 4: Reciprocity filter (always enabled) ──────────────────────────────
// Only add edge A↔B if B ∈ TOP_K(A) AND A ∈ TOP_K(B).
// Kills false bridges from random articles — no config needed, always on.
// ── Stage 5: Leiden CPM community detection ───────────────────────────────────
// CPM (Constant Potts Model) — no resolution limit, judges each cluster on its
// own internal density. Prevents small 2-article stories being swallowed into blobs.
// Higher CPM_RESOLUTION = smaller, tighter clusters.
exports.CPM_RESOLUTION = 0.06;
exports.MAX_COMMUNITY_SIZE = 15; // cap: keep top N articles by centroid similarity
// ── Stage 6: Story matching (post-clustering) ────────────────────────────────
// After Leiden produces article clusters, match each cluster to an existing story.
// Priority: existing story_id → centroid pre-filter → cross-encoder top-N → centroid fallback → create new
// Centroid cosine pre-filter: only stories above this become cross-encoder candidates
exports.STORY_CENTROID_CANDIDATE = 0.20;
// How many top centroid candidates to cross-encode (keeps N² cost tiny)
exports.STORY_MATCH_TOP_CANDIDATES = 3;
// Min cross-encoder score to link cluster to an existing story
exports.STORY_MATCH_THRESHOLD = 0.85;
// Centroid cosine fallback threshold (no cross-encoder match found)
exports.STORY_CENTROID_REUSE = 0.25;
// ── Fetch window ─────────────────────────────────────────────────────────────
exports.ARTICLE_LOOKBACK_HOURS = 24; // how far back to fetch unclustered articles
exports.STORY_LOOKBACK_HOURS = 48; // how far back to fetch existing stories
