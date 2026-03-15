"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.runGraphClustering = runGraphClustering;
require("dotenv/config");
const graphology_1 = require("graphology");
const src_1 = require("../../../../../packages/db/src");
const logger_1 = require("../logger");
const matcher_1 = require("./matcher");
const embeddings_1 = require("./embeddings");
const cross_encoder_1 = require("./cross-encoder");
const two_stage_1 = require("./two-stage");
const heuristics_1 = require("./heuristics");
const cluster_config_1 = require("./cluster-config");
// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
/** Single canonical key for edge map and cache lookups. Deterministic by DB ids. */
const edgeKey = (a, b) => [a, b].sort().join('_');
/** Normalize title for comparison: trim, collapse whitespace. */
function normalizeTitle(t) {
    return (t ?? '').replace(/\s+/g, ' ').trim();
}
/** Word-set Jaccard similarity (intersection / union). */
function titleWordJaccard(a, b) {
    const wa = new Set(normalizeTitle(a).split(/\s+/).filter(Boolean));
    const wb = new Set(normalizeTitle(b).split(/\s+/).filter(Boolean));
    if (wa.size === 0 && wb.size === 0)
        return 1;
    if (wa.size === 0 || wb.size === 0)
        return 0;
    let inter = 0;
    for (const w of wa)
        if (wb.has(w))
            inter++;
    return inter / (wa.size + wb.size - inter);
}
/** True if two titles are near-duplicate. */
function isNearDuplicateTitle(titleA, titleB, minJaccard) {
    const na = normalizeTitle(titleA);
    const nb = normalizeTitle(titleB);
    if (na === nb)
        return true;
    return titleWordJaccard(na, nb) >= minJaccard;
}
/** Strip HTML tags and return first BODY_WORD_LIMIT words. */
const BODY_WORD_LIMIT = 20;
function stripHtmlAndFirstWords(body) {
    if (!body)
        return '';
    const stripped = body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!stripped)
        return '';
    const words = stripped.split(/\s+/).filter(Boolean);
    return words.slice(0, BODY_WORD_LIMIT).join(' ');
}
/** Build cross-encoder input: title + first 20 words of body. */
function buildScoreInput(title, body) {
    const snippet = stripHtmlAndFirstWords(body);
    return snippet ? `${title}\n${snippet}` : title;
}
/** Compute L2-normalized centroid of a set of embeddings. */
function computeCentroid(embeddings) {
    const dim = embeddings[0].length;
    const avg = new Float32Array(dim);
    for (const emb of embeddings)
        for (let d = 0; d < dim; d++)
            avg[d] += emb[d];
    for (let d = 0; d < dim; d++)
        avg[d] /= embeddings.length;
    let norm = 0;
    for (let d = 0; d < dim; d++)
        norm += avg[d] * avg[d];
    norm = Math.sqrt(norm);
    if (norm > 0)
        for (let d = 0; d < dim; d++)
            avg[d] /= norm;
    return avg;
}
/** Max edge weight from a node to any other node in the community. Used for story_similarity_score. */
function maxEdgeWeightToCommunity(nodeKey, commKeys, graph) {
    let max = 0;
    for (const other of commKeys) {
        if (other === nodeKey)
            continue;
        if (graph.hasEdge(nodeKey, other)) {
            const w = graph.getEdgeAttribute(nodeKey, other, 'weight');
            if (w > max)
                max = w;
        }
    }
    return max;
}
// ---------------------------------------------------------------------------
// Leiden HTTP call
// ---------------------------------------------------------------------------
const AI_SERVER_URL = process.env.EMBED_SERVICE_URL ?? 'http://localhost:8000';
async function callLeidenCluster(nodes, edges, resolution) {
    if (nodes.length === 0)
        return {};
    const response = await fetch(`${AI_SERVER_URL}/cluster`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nodes, edges, resolution }),
    });
    if (!response.ok) {
        throw new Error(`Leiden /cluster endpoint returned ${response.status}: ${await response.text()}`);
    }
    const data = (await response.json());
    console.log(`[leiden] ${data.n_communities} communities (${data.n_singletons} singletons) from ${nodes.length} nodes / ${edges.length} edges`);
    return data.communities;
}
// ---------------------------------------------------------------------------
// Batch DB helpers
// ---------------------------------------------------------------------------
async function batchSaveEmbeddings(table, pairs) {
    await Promise.all(pairs.map(({ id, embedding }) => table === 'article'
        ? src_1.prisma.article.update({ where: { id }, data: { embedding } })
        : src_1.prisma.story.update({ where: { id }, data: { embedding } })));
}
async function batchLinkArticlesToStory(links) {
    const groups = new Map();
    const storyIds = new Set();
    for (const { articleId, storyId, score } of links) {
        storyIds.add(storyId);
        const rounded = Math.round(score * 100) / 100;
        const key = `${storyId}:${rounded}`;
        if (!groups.has(key))
            groups.set(key, { storyId, score: rounded, ids: [] });
        groups.get(key).ids.push(articleId);
    }
    await Promise.all(Array.from(groups.values()).map(({ storyId, score, ids }) => src_1.prisma.article.updateMany({
        where: { id: { in: ids } },
        data: { story_id: storyId, story_similarity_score: score },
    })));
    for (const storyId of storyIds) {
        await src_1.prisma.story.update({
            where: { id: storyId },
            data: { lastActivityAt: new Date() },
        });
    }
}
// ---------------------------------------------------------------------------
// Logging helpers
// ---------------------------------------------------------------------------
const STEP_LOG = (step, ms, data) => {
    const pairs = Object.entries(data).map(([k, v]) => `${k}: ${v}`).join(', ');
    console.log(`[STEP] ${step} — ${ms}ms | ${pairs}`);
};
function bucketBge(scores) {
    const buckets = [
        ['0.00-0.10', 0], ['0.10-0.20', 0], ['0.20-0.30', 0], ['0.30-0.40', 0],
        ['0.40-0.50', 0], ['0.50-0.60', 0], ['0.60-0.70', 0], ['0.70-0.80', 0],
        ['0.80-0.90', 0], ['0.90-0.95', 0], ['0.95-1.00', 0],
    ];
    for (const s of scores) {
        const v = Math.max(0, Math.min(s, 0.999999));
        const idx = v < 0.9 ? Math.floor(v * 10) : v < 0.95 ? 9 : 10;
        buckets[idx][1]++;
    }
    return buckets;
}
// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function runGraphClustering() {
    const runStart = Date.now();
    logger_1.logger.info({ ARTICLE_LOOKBACK_HOURS: cluster_config_1.ARTICLE_LOOKBACK_HOURS, STORY_LOOKBACK_HOURS: cluster_config_1.STORY_LOOKBACK_HOURS, BASE_THRESHOLD: cluster_config_1.BASE_THRESHOLD, NEAR_DUP_TITLE_JACCARD: cluster_config_1.NEAR_DUP_TITLE_JACCARD }, 'Graph clustering: starting');
    await (0, embeddings_1.preloadModel)();
    const since24h = new Date(Date.now() - cluster_config_1.ARTICLE_LOOKBACK_HOURS * 3600000);
    const since48h = new Date(Date.now() - cluster_config_1.STORY_LOOKBACK_HOURS * 3600000);
    // ── 1. Fetch ──────────────────────────────────────────────────────────────
    const fetchStart = Date.now();
    let rawArticles = await src_1.prisma.article.findMany({
        where: {
            story_id: null,
            published_at: { gte: since24h },
            category: { not: 'Mivzak' },
        },
        orderBy: { published_at: 'desc' },
        select: {
            id: true,
            title: true,
            description: true,
            published_at: true,
            embedding: true,
            source_id: true,
            source: { select: { name: true } },
        },
    });
    // Near-dup title dedup within same source only.
    // Keeps same-topic articles with different wording; only removes true duplicate headlines.
    const articlesBeforeNearDup = rawArticles.length;
    const bySource = new Map();
    for (const a of rawArticles) {
        const list = bySource.get(a.source_id) ?? [];
        list.push(a);
        bySource.set(a.source_id, list);
    }
    const toDrop = new Set();
    for (const [, group] of bySource) {
        for (let i = 0; i < group.length; i++) {
            if (toDrop.has(group[i].id))
                continue;
            for (let j = i + 1; j < group.length; j++) {
                if (toDrop.has(group[j].id))
                    continue;
                if (!isNearDuplicateTitle(group[i].title ?? '', group[j].title ?? '', cluster_config_1.NEAR_DUP_TITLE_JACCARD))
                    continue;
                // Keep the more recent article
                const keepI = (group[i].published_at?.getTime() ?? 0) >= (group[j].published_at?.getTime() ?? 0);
                toDrop.add(keepI ? group[j].id : group[i].id);
            }
        }
    }
    if (toDrop.size > 0) {
        rawArticles = rawArticles.filter((a) => !toDrop.has(a.id));
        console.log(`[cluster] Near-dup (title): ${articlesBeforeNearDup} → ${rawArticles.length} articles (dropped ${toDrop.size})`);
    }
    // Fetch active stories — used ONLY for story matching in Phase 6.
    // Stories are NOT added to the clustering graph.
    const rawStories = await src_1.prisma.story.findMany({
        where: { lastActivityAt: { gte: since48h } },
        select: { id: true, title: true, embedding: true, createdAt: true },
    });
    STEP_LOG('Fetch', Date.now() - fetchStart, { articles: rawArticles.length, stories: rawStories.length });
    if (rawArticles.length === 0) {
        console.log('[cluster] No unclustered articles found. Exiting.');
        return;
    }
    const articlesNeedingEmbedding = rawArticles.filter((a) => !a.embedding || !Array.isArray(a.embedding));
    const newArticleEmbeddings = new Map();
    if (articlesNeedingEmbedding.length > 0) {
        const pairs = [];
        const BATCH = 50;
        for (let offset = 0; offset < articlesNeedingEmbedding.length; offset += BATCH) {
            const chunk = articlesNeedingEmbedding.slice(offset, offset + BATCH);
            const batchEmbs = await (0, embeddings_1.embedArticleBatch)(chunk.map((a) => ({ title: a.title, content: '' })));
            for (let i = 0; i < chunk.length; i++) {
                newArticleEmbeddings.set(chunk[i].id, batchEmbs[i]);
                pairs.push({ id: chunk[i].id, embedding: batchEmbs[i] });
            }
        }
        await batchSaveEmbeddings('article', pairs);
        console.log(`[cluster] Generated ${pairs.length} new article embeddings`);
    }
    const storiesNeedingEmbedding = rawStories.filter((s) => !s.embedding || !Array.isArray(s.embedding));
    const newStoryEmbeddings = new Map();
    if (storiesNeedingEmbedding.length > 0) {
        const pairs = [];
        const BATCH = 50;
        for (let offset = 0; offset < storiesNeedingEmbedding.length; offset += BATCH) {
            const chunk = storiesNeedingEmbedding.slice(offset, offset + BATCH);
            const batchEmbs = await (0, embeddings_1.embedArticleBatch)(chunk.map((s) => ({ title: s.title, content: '' })));
            for (let i = 0; i < chunk.length; i++) {
                newStoryEmbeddings.set(chunk[i].id, batchEmbs[i]);
                pairs.push({ id: chunk[i].id, embedding: batchEmbs[i] });
            }
        }
        await batchSaveEmbeddings('story', pairs);
    }
    // ── 3. Build nodes ────────────────────────────────────────────────────────
    // Articles only — stories are NOT added to the clustering graph.
    // They are used only in Phase 6 story matching after Leiden runs.
    const nodes = [];
    for (const a of rawArticles) {
        const emb = Array.isArray(a.embedding) ? a.embedding : newArticleEmbeddings.get(a.id);
        if (!emb)
            continue;
        nodes.push({
            nodeKey: `article:${a.id}`,
            dbId: a.id,
            title: a.title ?? '',
            scoreInput: buildScoreInput(a.title ?? '', a.description ?? null),
            sourceName: a.source?.name ?? 'Unknown',
            embedding: (0, matcher_1.l2NormalizeToFloat32Array)(emb),
            createdAt: a.published_at ?? new Date(0),
        });
    }
    // Story nodes for Phase 6 matching only
    const storyNodes = [];
    for (const s of rawStories) {
        const emb = Array.isArray(s.embedding) ? s.embedding : newStoryEmbeddings.get(s.id);
        if (!emb)
            continue;
        storyNodes.push({
            dbId: s.id,
            title: s.title ?? '',
            embedding: (0, matcher_1.l2NormalizeToFloat32Array)(emb),
        });
    }
    // ── 4. Load edge cache ────────────────────────────────────────────────────
    const articleIds = nodes.map((n) => n.dbId);
    const edgeMap = new Map();
    if (articleIds.length > 0) {
        const cachedEdges = await src_1.prisma.articleEdge.findMany({
            where: {
                OR: [{ articleAId: { in: articleIds } }, { articleBId: { in: articleIds } }],
            },
            select: { articleAId: true, articleBId: true, score: true },
        });
        for (const e of cachedEdges) {
            edgeMap.set(edgeKey(e.articleAId, e.articleBId), e.score);
        }
        console.log(`[cluster] Loaded ${edgeMap.size} cached edges from ArticleEdge`);
    }
    // ── 5. Candidate generation with reciprocity filter ───────────────────────
    const graphStart = Date.now();
    const allBgeScores = [];
    // Step 5a: compute TOP_K for every article, store in topKTargets map.
    // topKTargets[i] = set of node indices that article i picked as TOP_K neighbors.
    const topKTargets = new Map();
    for (let i = 0; i < nodes.length; i++) {
        const nodeA = nodes[i];
        const neighbors = [];
        for (let j = 0; j < nodes.length; j++) {
            if (i === j)
                continue;
            const nodeB = nodes[j];
            const hoursApart = Math.abs(nodeA.createdAt.getTime() - nodeB.createdAt.getTime()) / 3600000;
            if (hoursApart > cluster_config_1.CANDIDATE_MAX_HOURS_APART)
                continue;
            const bgeSim = (0, matcher_1.cosineSimilarityTyped)(nodeA.embedding, nodeB.embedding);
            allBgeScores.push(bgeSim);
            if (bgeSim < cluster_config_1.BGE_CANDIDATE_THRESHOLD)
                continue;
            neighbors.push({ j, bgeSim, rankingScore: bgeSim - hoursApart * cluster_config_1.BGE_TIME_DECAY_FACTOR });
        }
        neighbors.sort((a, b) => b.rankingScore - a.rankingScore);
        topKTargets.set(i, new Set(neighbors.slice(0, cluster_config_1.TOP_K).map((n) => n.j)));
    }
    const candidatePairs = [];
    const pairsToScore = [];
    const seenPairs = new Set();
    let vetoedByReciprocity = 0;
    let nearDupFastPath = 0;
    for (let i = 0; i < nodes.length; i++) {
        const targetsOfI = topKTargets.get(i) ?? new Set();
        for (const j of targetsOfI) {
            if (j <= i)
                continue; // process each pair once
            const pk = `${i}-${j}`;
            if (seenPairs.has(pk))
                continue;
            seenPairs.add(pk);
            // RECIPROCITY CHECK: j must also have picked i in its TOP_K
            if (!(topKTargets.get(j) ?? new Set()).has(i)) {
                vetoedByReciprocity++;
                continue;
            }
            const nodeA = nodes[i];
            const nodeB = nodes[j];
            // Near-dup fast path: nearly identical titles skip cross-encoder entirely.
            // NEAR_DUP_FAST_PATH_JACCARD = 1.01 by default (disabled).
            if (isNearDuplicateTitle(nodeA.title, nodeB.title, cluster_config_1.NEAR_DUP_FAST_PATH_JACCARD)) {
                nearDupFastPath++;
                candidatePairs.push({ i, j, bgeSim: 1.0, score: 1.0 });
                continue;
            }
            // Recompute bgeSim for this specific pair
            const bgeSim = (0, matcher_1.cosineSimilarityTyped)(nodeA.embedding, nodeB.embedding);
            // Check ArticleEdge cache — avoids re-scoring already-seen pairs
            const cached = edgeMap.get(edgeKey(nodeA.dbId, nodeB.dbId));
            const pair = { i, j, bgeSim, score: cached };
            candidatePairs.push(pair);
            if (cached === undefined)
                pairsToScore.push(pair);
        }
    }
    // Log BGE distribution
    console.log('[cluster] BGE distribution (all pairs within time window, before BGE threshold):');
    for (const [label, count] of bucketBge(allBgeScores)) {
        console.log(`  ${label}: ${count} pairs`);
    }
    const cachedCount = candidatePairs.length - pairsToScore.length - nearDupFastPath;
    console.log(`[cluster] Reciprocity: vetoed ${vetoedByReciprocity} | fast-path: ${nearDupFastPath} | to score: ${pairsToScore.length} | cached: ${cachedCount}`);
    // ── 6. Cross-encoder scoring ──────────────────────────────────────────────
    const CHUNK_SIZE = 64;
    let totalScored = 0;
    const scoringStart = Date.now();
    while (totalScored < pairsToScore.length) {
        const chunk = pairsToScore.slice(totalScored, totalScored + CHUNK_SIZE);
        const inputs = chunk.map(({ i, j, bgeSim }) => ({
            titleA: nodes[i].scoreInput,
            titleB: nodes[j].scoreInput,
            bgeSim,
        }));
        const chunkStart = Date.now();
        const scores = await (0, two_stage_1.twoStageScore)(inputs);
        const chunkMs = Date.now() - chunkStart;
        const toInsert = [];
        for (let idx = 0; idx < chunk.length; idx++) {
            const pair = chunk[idx];
            const score = scores[idx] ?? 0;
            pair.score = score;
            const nodeA = nodes[pair.i];
            const nodeB = nodes[pair.j];
            const [idA, idB] = [nodeA.dbId, nodeB.dbId].sort();
            toInsert.push({ articleAId: idA, articleBId: idB, score });
            edgeMap.set(edgeKey(idA, idB), score);
        }
        totalScored += chunk.length;
        if (toInsert.length > 0) {
            await src_1.prisma.articleEdge.createMany({ data: toInsert, skipDuplicates: true });
        }
        const elapsed = (Date.now() - scoringStart) / 1000;
        const avg = elapsed > 0 ? totalScored / elapsed : 0;
        process.stdout.write(`\r[cross-encoder] ${totalScored}/${pairsToScore.length} | cur: ${(chunk.length * 1000 / Math.max(1, chunkMs)).toFixed(1)} | avg: ${avg.toFixed(1)} pairs/sec`);
    }
    if (pairsToScore.length > 0)
        process.stdout.write('\n');
    // ── 7. Build article-only graph ───────────────────────────────────────────
    // Edge weight = cross-encoder score (0.82–1.0 after heuristics threshold).
    // Only reciprocal pairs that survive heuristics enter the graph.
    const graph = new graphology_1.UndirectedGraph();
    for (const node of nodes) {
        graph.addNode(node.nodeKey, { dbId: node.dbId, title: node.title });
    }
    let edgeCount = 0;
    let vetoedByHeuristics = 0;
    // Log cross-encoder score distribution
    const rawScores = candidatePairs.map((p) => p.score ?? 0);
    const ceBuckets = [
        ['0.00-0.10', 0], ['0.10-0.20', 0], ['0.20-0.30', 0], ['0.30-0.40', 0],
        ['0.40-0.50', 0], ['0.50-0.60', 0], ['0.60-0.70', 0], ['0.70-0.80', 0],
        ['0.80-0.90', 0], ['0.90-1.00', 0],
    ];
    for (const s of rawScores)
        ceBuckets[Math.min(Math.floor(s * 10), 9)][1]++;
    console.log('[cluster] Cross-encoder score distribution (after reciprocity filter):');
    for (const [label, count] of ceBuckets)
        console.log(`  ${label}: ${count}`);
    for (let k = 0; k < candidatePairs.length; k++) {
        const { i, j } = candidatePairs[k];
        const nodeA = nodes[i];
        const nodeB = nodes[j];
        const score = rawScores[k];
        const finalScore = (0, heuristics_1.applyHeuristics)(score, nodeA.title, nodeB.title, nodeA.createdAt, nodeB.createdAt);
        if (finalScore <= 0) {
            vetoedByHeuristics++;
            continue;
        }
        graph.addEdge(nodeA.nodeKey, nodeB.nodeKey, { weight: finalScore });
        edgeCount++;
    }
    console.log(`[cluster] After heuristics: vetoed ${vetoedByHeuristics}, ${edgeCount} edges in graph`);
    STEP_LOG('Build graph', Date.now() - graphStart, { nodes: graph.order, edges: edgeCount });
    if (edgeCount === 0) {
        console.log('[cluster] No edges after filtering. Exiting.');
        return;
    }
    // ── 8. Leiden CPM clustering ──────────────────────────────────────────────
    // Send article-only graph to Python FastAPI /cluster endpoint.
    // Leiden CPM: no resolution limit, well-connected community guarantee.
    const leidenStart = Date.now();
    const leidenNodes = nodes.map((n) => n.nodeKey);
    const leidenEdges = [];
    graph.forEachEdge((_edge, attrs, source, target) => {
        leidenEdges.push([source, target, attrs.weight]);
    });
    const communities = await callLeidenCluster(leidenNodes, leidenEdges, cluster_config_1.CPM_RESOLUTION);
    // Group nodes by community id
    const commMap = new Map();
    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const commId = communities[node.nodeKey];
        // Nodes not assigned to any community are isolated singletons — give them a unique negative id
        const id = commId !== undefined ? commId : -(i + 1);
        if (!commMap.has(id))
            commMap.set(id, []);
        commMap.get(id).push(node);
    }
    STEP_LOG('Leiden CPM', Date.now() - leidenStart, { communities: commMap.size });
    // ── 9. Story matching (Phase 6) ───────────────────────────────────────────
    // For each Leiden cluster, find or create the right story.
    //
    // Priority:
    // 1. Any article in cluster already has story_id → use it (run continuity)
    // 2. Centroid cosine pre-filter → cross-encoder top-N candidates → best match
    // 3. Centroid cosine fallback (no cross-encoder match)
    // 4. Create new story
    const dbWriteStart = Date.now();
    let linked = 0;
    let created = 0;
    let reused = 0;
    let savedIndex = 0;
    // Pre-fetch existing story_ids for all articles in this run
    // This is Step 1 — primary continuity mechanism across runs every 10 min
    const existingStoryIds = new Map(); // articleId → storyId
    if (articleIds.length > 0) {
        const alreadyLinked = await src_1.prisma.article.findMany({
            where: { id: { in: articleIds }, story_id: { not: null } },
            select: { id: true, story_id: true },
        });
        for (const a of alreadyLinked) {
            if (a.story_id)
                existingStoryIds.set(a.id, a.story_id);
        }
        if (existingStoryIds.size > 0) {
            console.log(`[cluster] ${existingStoryIds.size} articles already have story_id (continuity anchors)`);
        }
    }
    const writableCount = Array.from(commMap.values()).filter((c) => c.length >= 2).length;
    console.log('\n── Clustering Results ──');
    for (const [commId, commNodes] of commMap.entries()) {
        // Singletons (1 article, no connections) — leave unlinked
        if (commNodes.length < 2)
            continue;
        savedIndex++;
        // Cap community size: keep top MAX_COMMUNITY_SIZE by centroid similarity
        let articleNodes = commNodes;
        if (articleNodes.length > cluster_config_1.MAX_COMMUNITY_SIZE) {
            const centroid = computeCentroid(articleNodes.map((a) => a.embedding));
            articleNodes = [...articleNodes]
                .map((a) => ({ node: a, sim: (0, matcher_1.cosineSimilarityTyped)(a.embedding, centroid) }))
                .sort((x, y) => y.sim - x.sim)
                .slice(0, cluster_config_1.MAX_COMMUNITY_SIZE)
                .map((x) => x.node);
            console.log(`[cluster] Community ${commId}: capped to ${cluster_config_1.MAX_COMMUNITY_SIZE} articles (was ${commNodes.length})`);
        }
        // Compute cluster centroid for story matching steps 2 and 3
        const clusterCentroid = computeCentroid(articleNodes.map((a) => a.embedding));
        // Seed article = highest degree node (most connected in graph) — used as story title
        const seedArticle = articleNodes.reduce((best, a) => graph.degree(a.nodeKey) > graph.degree(best.nodeKey) ? a : best);
        let matchedStoryId = null;
        let matchedStoryTitle = null;
        let matchReason = '';
        // ── Step 1: existing story_id ─────────────────────────────────────────
        // If any article was already linked to a story in a previous run, anchor
        // the whole cluster to that story. This is the primary continuity mechanism.
        for (const a of articleNodes) {
            const sid = existingStoryIds.get(a.dbId);
            if (sid) {
                matchedStoryId = sid;
                matchReason = 'existing story_id';
                break;
            }
        }
        // ── Step 2: centroid pre-filter + cross-encoder top-N ─────────────────
        if (!matchedStoryId && storyNodes.length > 0) {
            // Pre-filter: get top STORY_MATCH_TOP_CANDIDATES stories by centroid cosine
            const candidates = storyNodes
                .map((s) => ({ story: s, sim: (0, matcher_1.cosineSimilarityTyped)(clusterCentroid, s.embedding) }))
                .filter((c) => c.sim >= cluster_config_1.STORY_CENTROID_CANDIDATE)
                .sort((a, b) => b.sim - a.sim)
                .slice(0, cluster_config_1.STORY_MATCH_TOP_CANDIDATES);
            if (candidates.length > 0) {
                // Cross-encode seed article against each candidate story title
                const crossPairs = candidates.map((c) => [
                    seedArticle.scoreInput,
                    c.story.title,
                ]);
                const crossScores = await (0, cross_encoder_1.scorePairs)(crossPairs);
                let bestScore = 0;
                let bestCandidate = null;
                for (let idx = 0; idx < candidates.length; idx++) {
                    if ((crossScores[idx] ?? 0) > bestScore) {
                        bestScore = crossScores[idx] ?? 0;
                        bestCandidate = candidates[idx];
                    }
                }
                if (bestCandidate && bestScore >= cluster_config_1.STORY_MATCH_THRESHOLD) {
                    matchedStoryId = bestCandidate.story.dbId;
                    matchedStoryTitle = bestCandidate.story.title;
                    matchReason = `cross-encoder (score: ${bestScore.toFixed(3)})`;
                }
            }
        }
        // ── Step 3: centroid cosine fallback ──────────────────────────────────
        if (!matchedStoryId && storyNodes.length > 0) {
            let bestSim = 0;
            let bestStory = null;
            for (const s of storyNodes) {
                const sim = (0, matcher_1.cosineSimilarityTyped)(clusterCentroid, s.embedding);
                if (sim > bestSim) {
                    bestSim = sim;
                    bestStory = s;
                }
            }
            if (bestStory && bestSim >= cluster_config_1.STORY_CENTROID_REUSE) {
                matchedStoryId = bestStory.dbId;
                matchedStoryTitle = bestStory.title;
                matchReason = `centroid fallback (sim: ${bestSim.toFixed(3)})`;
                // Update story centroid to reflect new articles
                await src_1.prisma.story.update({
                    where: { id: matchedStoryId },
                    data: {
                        embedding: Array.from(clusterCentroid),
                        centroidMatch: bestSim,
                    },
                });
            }
        }
        // ── Step 4: create new story ──────────────────────────────────────────
        if (!matchedStoryId) {
            const newStory = await src_1.prisma.story.create({
                data: {
                    title: seedArticle.title,
                    embedding: Array.from(clusterCentroid),
                },
            });
            matchedStoryId = newStory.id;
            matchedStoryTitle = newStory.title;
            matchReason = 'new story created';
            created++;
        }
        else {
            reused++;
        }
        // Link all articles to the matched/created story
        const articleNodeKeys = articleNodes.map((a) => a.nodeKey);
        await batchLinkArticlesToStory(articleNodes.map((a) => ({
            articleId: a.dbId,
            storyId: matchedStoryId,
            score: maxEdgeWeightToCommunity(a.nodeKey, articleNodeKeys, graph),
        })));
        linked += articleNodes.length;
        process.stdout.write(`\r[cluster] Writing to DB: ${savedIndex}/${writableCount}`);
        const label = created > reused ? '[NEW STORY]' : '[LINKED → STORY]';
        console.log(`\n${label} "${matchedStoryTitle ?? matchedStoryId}" (${matchReason})`);
        for (const a of articleNodes) {
            console.log(`  - [${a.sourceName}] "${a.title}"`);
        }
    }
    process.stdout.write('\n');
    STEP_LOG('DB writes', Date.now() - dbWriteStart, { written: savedIndex, linked, created, reused });
    console.log(`\n── Summary: ${linked} articles linked | ${created} new stories | ${reused} stories reused ──`);
    STEP_LOG('Total run', Date.now() - runStart, { linked, created, reused });
}
