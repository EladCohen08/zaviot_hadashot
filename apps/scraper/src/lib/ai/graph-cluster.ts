import 'dotenv/config';
import { UndirectedGraph } from 'graphology';
import louvain from 'graphology-communities-louvain';
import { prisma, Prisma } from '../../../../../packages/db/src';
import { logger } from '../logger';
import { cosineSimilarityTyped, l2NormalizeToFloat32Array } from './matcher';
import { embedArticleBatch, preloadModel } from './embeddings';
import { twoStageScore } from './two-stage';
import { applyHeuristics } from './heuristics';
import {
  ARTICLE_LOOKBACK_HOURS,
  BGE_CANDIDATE_THRESHOLD,
  BGE_TIME_DECAY_FACTOR,
  CANDIDATE_MAX_HOURS_APART,
  EDGE_THRESHOLD,
  EXPANSION_BATCH,
  HOPELESS_THRESHOLD,
  LOUVAIN_RESOLUTION,
  MAX_CANDIDATES_TOTAL,
  MAX_COMMUNITY_SIZE,
  NEAR_DUP_TITLE_JACCARD,
  PASS1_CANDIDATES,
  SATISFIED_EDGES,
  STORY_CENTROID_REUSE,
  STORY_LOOKBACK_HOURS,
} from './cluster-config';

export { EDGE_THRESHOLD as EDGE_WEIGHT_THRESHOLD } from './cluster-config';

/** Single canonical key for edge map and cache lookups. Deterministic by DB ids so cache is stable across runs. */
const edgeKey = (a: string, b: string) => [a, b].sort().join('_');

/** All edges within a set of nodes (each edge once, with weight). */
function getEdgesInCommunity(
  commNodes: ClusterNode[],
  graph: UndirectedGraph<{ type: NodeType; dbId: string; title: string }, { weight: number }>
): Array<{ a: ClusterNode; b: ClusterNode; weight: number }> {
  const out: Array<{ a: ClusterNode; b: ClusterNode; weight: number }> = [];
  const keySet = new Set(commNodes.map((n) => n.nodeKey));
  for (let i = 0; i < commNodes.length; i++) {
    for (let j = i + 1; j < commNodes.length; j++) {
      const ka = commNodes[i].nodeKey;
      const kb = commNodes[j].nodeKey;
      if (graph.hasEdge(ka, kb)) out.push({ a: commNodes[i], b: commNodes[j], weight: graph.getEdgeAttribute(ka, kb, 'weight') });
    }
  }
  return out;
}

/** Max edge weight from node to any node in the community (or 0 if none). */
function maxEdgeWeightToCommunity(
  node: ClusterNode,
  commNodes: ClusterNode[],
  graph: UndirectedGraph<{ type: NodeType; dbId: string; title: string }, { weight: number }>
): number {
  let max = 0;
  for (const other of commNodes) {
    if (other.nodeKey === node.nodeKey) continue;
    if (graph.hasEdge(node.nodeKey, other.nodeKey)) {
      const w = graph.getEdgeAttribute(node.nodeKey, other.nodeKey, 'weight');
      if (w > max) max = w;
    }
  }
  return max;
}

// ---------------------------------------------------------------------------
// Cross-encoder input: title + first 20 words of body (HTML stripped)
// ---------------------------------------------------------------------------
const BODY_WORD_LIMIT = 20;

/** Strip HTML tags and collapse whitespace, then return first BODY_WORD_LIMIT words (or full text if shorter). */
function stripHtmlAndFirstWords(body: string | null): string {
  if (body == null || typeof body !== 'string') return '';
  const stripped = body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!stripped) return '';
  const words = stripped.split(/\s+/).filter(Boolean);
  if (words.length <= BODY_WORD_LIMIT) return words.join(' ');
  return words.slice(0, BODY_WORD_LIMIT).join(' ');
}

/** Build the string sent to the cross-encoder: title + newline + first 20 words of body (or title only if no body). */
function buildScoreInput(title: string, body: string | null): string {
  const snippet = stripHtmlAndFirstWords(body);
  return snippet ? `${title}\n${snippet}` : title;
}

/** Normalize title for comparison: trim, collapse whitespace. */
function normalizeTitle(t: string): string {
  return (t ?? '').replace(/\s+/g, ' ').trim();
}

/** Word-set Jaccard similarity (intersection / union). Words are split on whitespace. */
function titleWordJaccard(a: string, b: string): number {
  const wa = new Set(normalizeTitle(a).split(/\s+/).filter(Boolean));
  const wb = new Set(normalizeTitle(b).split(/\s+/).filter(Boolean));
  if (wa.size === 0 && wb.size === 0) return 1;
  if (wa.size === 0 || wb.size === 0) return 0;
  let inter = 0;
  for (const w of wa) {
    if (wb.has(w)) inter++;
  }
  return inter / (wa.size + wb.size - inter);
}

/** True if two titles are near-duplicate: normalized equal or word Jaccard >= minJaccard. */
function isNearDuplicateTitle(titleA: string, titleB: string, minJaccard: number): boolean {
  const na = normalizeTitle(titleA);
  const nb = normalizeTitle(titleB);
  if (na === nb) return true;
  return titleWordJaccard(na, nb) >= minJaccard;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
type NodeType = 'article' | 'story';

interface ClusterNode {
  nodeKey: string;
  type: NodeType;
  dbId: string;
  title: string;
  /** Full string sent to cross-encoder: title + optional first 20 words of body */
  scoreInput: string;
  sourceName?: string;
  embedding: Float32Array;
  createdAt: Date;
}

// ---------------------------------------------------------------------------
// Batch DB helpers
// ---------------------------------------------------------------------------
async function batchSaveEmbeddings(
  table: 'article' | 'story',
  pairs: Array<{ id: string; embedding: number[] }>
): Promise<void> {
  await Promise.all(
    pairs.map(({ id, embedding }) =>
      table === 'article'
        ? prisma.article.update({ where: { id }, data: { embedding } })
        : prisma.story.update({ where: { id }, data: { embedding } })
    )
  );
}

async function batchLinkArticlesToStory(
  links: Array<{ articleId: string; storyId: string; score: number }>
): Promise<void> {
  const groups = new Map<string, { storyId: string; score: number; ids: string[] }>();
  const storyIds = new Set<string>();
  for (const { articleId, storyId, score } of links) {
    storyIds.add(storyId);
    const rounded = Math.round(score * 100) / 100;
    const key = `${storyId}:${rounded}`;
    if (!groups.has(key)) groups.set(key, { storyId, score: rounded, ids: [] });
    groups.get(key)!.ids.push(articleId);
  }
  await Promise.all(
    Array.from(groups.values()).map(({ storyId, score, ids }) =>
      prisma.article.updateMany({
        where: { id: { in: ids } },
        data: { story_id: storyId, story_similarity_score: score },
      })
    )
  );
  for (const storyId of storyIds) {
    await prisma.story.update({
      where: { id: storyId },
      data: { lastActivityAt: new Date() },
    });
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
const STEP_LOG = (step: string, ms: number, data: Record<string, number | string>) => {
  const pairs = Object.entries(data).map(([k, v]) => `${k}: ${v}`).join(', ');
  console.log(`[STEP] ${step} — ${ms}ms | ${pairs}`);
};

export async function runGraphClustering(): Promise<void> {
  const runStart = Date.now();
  logger.info(
    {
      ARTICLE_LOOKBACK_HOURS,
      STORY_LOOKBACK_HOURS,
      EDGE_THRESHOLD,
      NEAR_DUP_TITLE_JACCARD,
    },
    'Graph clustering: starting'
  );
  await preloadModel();

  const since24h = new Date(Date.now() - ARTICLE_LOOKBACK_HOURS * 3_600_000);
  const since48h = new Date(Date.now() - STORY_LOOKBACK_HOURS * 3_600_000);

  // 1. Fetch ---------------------------------------------------------------
  const fetchStart = Date.now();
  let rawArticles = await prisma.article.findMany({
    where: { story_id: null, published_at: { gte: since24h } },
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

  // Pre-clustering dedup: within each source, drop only when TITLES are nearly identical (not BGE).
  // Keeps same-topic articles with different wording; only removes true duplicate headlines.
  const articlesBeforeNearDup = rawArticles.length;
  const bySource = new Map<string, typeof rawArticles>();
  for (const a of rawArticles) {
    const list = bySource.get(a.source_id) ?? [];
    list.push(a);
    bySource.set(a.source_id, list);
  }
  const toDrop = new Set<string>();
  for (const [, group] of bySource) {
    for (let i = 0; i < group.length; i++) {
      if (toDrop.has(group[i].id)) continue;
      const titleI = group[i].title ?? '';
      for (let j = i + 1; j < group.length; j++) {
        if (toDrop.has(group[j].id)) continue;
        const titleJ = group[j].title ?? '';
        if (!isNearDuplicateTitle(titleI, titleJ, NEAR_DUP_TITLE_JACCARD)) continue;
        const keep = (group[i].published_at?.getTime() ?? 0) >= (group[j].published_at?.getTime() ?? 0) ? group[i].id : group[j].id;
        const drop = keep === group[i].id ? group[j].id : group[i].id;
        toDrop.add(drop);
      }
    }
  }
  if (toDrop.size > 0) {
    rawArticles = rawArticles.filter((a) => !toDrop.has(a.id));
    console.log(`[cluster] Near-dup (title): ${articlesBeforeNearDup} → ${rawArticles.length} articles (dropped ${toDrop.size})`);
  }

  const rawStories = await prisma.story.findMany({
    where: { lastActivityAt: { gte: since48h } },
    select: { id: true, title: true, embedding: true, createdAt: true },
  });

  STEP_LOG('Fetch articles/stories from DB', Date.now() - fetchStart, {
    articles: rawArticles.length,
    stories: rawStories.length,
  });

  if (rawArticles.length === 0) return;

  // 2. Generate missing embeddings -----------------------------------------
  type ArticleRow = (typeof rawArticles)[number];
  type StoryRow = (typeof rawStories)[number];

  const articlesNeedingEmbedding = rawArticles.filter((a: ArticleRow) => !a.embedding || !Array.isArray(a.embedding));
  const newArticleEmbeddings = new Map<string, number[]>();

  if (articlesNeedingEmbedding.length > 0) {
    const total = articlesNeedingEmbedding.length;
    const pairs: Array<{ id: string; embedding: number[] }> = [];
    const BATCH = 50;
    for (let offset = 0; offset < total; offset += BATCH) {
      const chunk = articlesNeedingEmbedding.slice(offset, offset + BATCH);
      const batchEmbs = await embedArticleBatch(chunk.map((a: ArticleRow) => ({ title: a.title, content: '' })));
      for (let i = 0; i < chunk.length; i++) {
        newArticleEmbeddings.set(chunk[i].id, batchEmbs[i]);
        pairs.push({ id: chunk[i].id, embedding: batchEmbs[i] });
      }
    }
    await batchSaveEmbeddings('article', pairs);
  }

  const storiesNeedingEmbedding = rawStories.filter((s: StoryRow) => !s.embedding || !Array.isArray(s.embedding));
  const newStoryEmbeddings = new Map<string, number[]>();

  if (storiesNeedingEmbedding.length > 0) {
    const total = storiesNeedingEmbedding.length;
    const pairs: Array<{ id: string; embedding: number[] }> = [];
    const BATCH = 50;
    for (let offset = 0; offset < total; offset += BATCH) {
      const chunk = storiesNeedingEmbedding.slice(offset, offset + BATCH);
      const batchEmbs = await embedArticleBatch(chunk.map((s: StoryRow) => ({ title: s.title, content: '' })));
      for (let i = 0; i < chunk.length; i++) {
        newStoryEmbeddings.set(chunk[i].id, batchEmbs[i]);
        pairs.push({ id: chunk[i].id, embedding: batchEmbs[i] });
      }
    }
    await batchSaveEmbeddings('story', pairs);
  }

  // 3. Build nodes ---------------------------------------------------------
  const nodes: ClusterNode[] = [];

  // Normalize embeddings so dot product = cosine. DB may contain legacy unnormalized vectors.
  for (const a of rawArticles) {
    const emb = Array.isArray(a.embedding) ? (a.embedding as number[]) : newArticleEmbeddings.get(a.id);
    if (!emb) continue;
    nodes.push({
      nodeKey: `article:${a.id}`,
      type: 'article',
      dbId: a.id,
      title: a.title,
      scoreInput: buildScoreInput(a.title, a.description ?? null),
      sourceName: a.source?.name ?? 'Unknown',
      embedding: l2NormalizeToFloat32Array(emb),
      createdAt: a.published_at ?? new Date(0),
    });
  }

  for (const s of rawStories) {
    const emb = Array.isArray(s.embedding) ? (s.embedding as number[]) : newStoryEmbeddings.get(s.id);
    if (!emb) continue;
    nodes.push({
      nodeKey: `story:${s.id}`,
      type: 'story',
      dbId: s.id,
      title: s.title,
      scoreInput: s.title,
      embedding: l2NormalizeToFloat32Array(emb),
      createdAt: s.createdAt,
    });
  }

  // 4. Edge cache: load existing ArticleEdge for current article set ---------
  const articleIds = nodes.filter((n) => n.type === 'article').map((n) => n.dbId);
  const edgeMap = new Map<string, number>();
  if (articleIds.length > 0) {
    const edges = await prisma.articleEdge.findMany({
      where: {
        OR: [{ articleAId: { in: articleIds } }, { articleBId: { in: articleIds } }],
      },
      select: { articleAId: true, articleBId: true, score: true },
    });
    for (const e of edges) {
      edgeMap.set(edgeKey(e.articleAId, e.articleBId), e.score);
    }
  }

  // 5. Build graph (adaptive two-pass candidate selection) ------------------
  const graphStart = Date.now();
  const graph = new UndirectedGraph<{ type: NodeType; dbId: string; title: string }, { weight: number }>();

  for (const node of nodes) graph.addNode(node.nodeKey, { type: node.type, dbId: node.dbId, title: node.title });

  let edgeCount = 0;
  const allBgeScores: number[] = [];

  function bucketBge(scores: number[]): [string, number][] {
    const bgeBuckets: [string, number][] = [
      ['0.00-0.10', 0],
      ['0.10-0.20', 0],
      ['0.20-0.30', 0],
      ['0.30-0.40', 0],
      ['0.40-0.50', 0],
      ['0.50-0.60', 0],
      ['0.60-0.70', 0],
      ['0.70-0.80', 0],
      ['0.80-0.90', 0],
      ['0.90-0.95', 0],
      ['0.95-1.00', 0],
    ];
    for (const bgeSim of scores) {
      const s = Math.max(0, Math.min(bgeSim, 0.999999));
      const idx = s < 0.9 ? Math.floor(s * 10) : s < 0.95 ? 9 : 10;
      bgeBuckets[idx][1]++;
    }
    return bgeBuckets;
  }

  const pairKeyFromIdx = (i: number, j: number) => `${Math.min(i, j)}-${Math.max(i, j)}`;

  // Article node indices only (for per-article state and waiting lists)
  const articleIndices = nodes
    .map((n, idx) => (n.type === 'article' ? idx : -1))
    .filter((idx) => idx >= 0);

  // Pre-computation: per-article waiting list (rankingScore desc, capped at MAX_CANDIDATES_TOTAL)
  const waitingList = new Map<number, Array<{ j: number; bgeSim: number }>>();
  for (const i of articleIndices) {
    const neighbors: Array<{ j: number; bgeSim: number; rankingScore: number }> = [];
    for (let j = 0; j < nodes.length; j++) {
      if (i === j) continue;
      const hoursApart = Math.abs(nodes[i].createdAt.getTime() - nodes[j].createdAt.getTime()) / 3_600_000;
      if (hoursApart > CANDIDATE_MAX_HOURS_APART) continue;
      const bgeSim = cosineSimilarityTyped(nodes[i].embedding, nodes[j].embedding);
      allBgeScores.push(bgeSim);
      if (bgeSim < BGE_CANDIDATE_THRESHOLD) continue;
      const rankingScore = bgeSim - hoursApart * BGE_TIME_DECAY_FACTOR;
      neighbors.push({ j, bgeSim, rankingScore });
    }
    neighbors.sort((a, b) => b.rankingScore - a.rankingScore);
    waitingList.set(i, neighbors.slice(0, MAX_CANDIDATES_TOTAL).map(({ j, bgeSim }) => ({ j, bgeSim })));
  }
  process.stdout.write(`\r[cluster] Pre-computed waiting lists for ${articleIndices.length} articles\n`);

  // Partner index: for article j, position of neighbor i in j's waiting list (for advancing nextIndex when consuming (i,j))
  const partnerIndex = new Map<number, Map<number, number>>();
  for (const j of articleIndices) {
    const list = waitingList.get(j)!;
    const map = new Map<number, number>();
    for (let p = 0; p < list.length; p++) map.set(list[p].j, p);
    partnerIndex.set(j, map);
  }

  // BGE distribution BEFORE any filtering (all pairs within time window)
  console.log('[cluster] BGE distribution (all pairs within time window, before BGE threshold):');
  for (const [label, count] of bucketBge(allBgeScores)) {
    console.log(`  ${label}: ${count} pairs`);
  }

  // All pairs we consider (queued or cached), with score filled in as we go
  const allPairsMap = new Map<string, { i: number; j: number; bgeSim: number; score?: number }>();
  const queue: Array<{ pairKey: string; i: number; j: number; bgeSim: number }> = [];
  const queuedOrScored = new Set<string>();
  const nextIndex = new Map<number, number>();
  const edgesFound = new Map<number, number>();
  const done = new Set<number>();
  const expandedArticles = new Set<number>();
  const hitCeilingArticles = new Set<number>();
  const hopelessExitArticles = new Set<number>();
  const maxScorePerArticle = new Map<number, number>();
  const scoredCountPerArticle = new Map<number, number>();
  for (const i of articleIndices) {
    nextIndex.set(i, 0);
    edgesFound.set(i, 0);
    maxScorePerArticle.set(i, 0);
    scoredCountPerArticle.set(i, 0);
  }

  function pullCandidates(fromArticle: number, count: number): void {
    const list = waitingList.get(fromArticle)!;
    for (let c = 0; c < count; c++) {
      const pos = nextIndex.get(fromArticle) ?? 0;
      if (pos >= list.length) break;
      const entry = list[pos];
      if (entry === undefined) break;
      const { j, bgeSim } = entry;
      const pk = pairKeyFromIdx(fromArticle, j);
      const nodeA = nodes[fromArticle];
      const nodeB = nodes[j];
      const cached =
        nodeA.type === 'article' && nodeB.type === 'article'
          ? edgeMap.get(edgeKey(nodeA.dbId, nodeB.dbId))
          : undefined;
      const mi = Math.min(fromArticle, j);
      const mj = Math.max(fromArticle, j);
      if (cached !== undefined) {
        allPairsMap.set(pk, { i: mi, j: mj, bgeSim, score: cached });
        if (cached >= EDGE_THRESHOLD) {
          edgesFound.set(fromArticle, (edgesFound.get(fromArticle) ?? 0) + 1);
          edgesFound.set(j, (edgesFound.get(j) ?? 0) + 1);
        }
        if (articleIndices.includes(fromArticle)) {
          const cur = maxScorePerArticle.get(fromArticle) ?? 0;
          maxScorePerArticle.set(fromArticle, Math.max(cur, cached));
        }
        if (articleIndices.includes(j)) {
          const cur = maxScorePerArticle.get(j) ?? 0;
          maxScorePerArticle.set(j, Math.max(cur, cached));
        }
        scoredCountPerArticle.set(fromArticle, (scoredCountPerArticle.get(fromArticle) ?? 0) + 1);
        if (articleIndices.includes(j)) {
          scoredCountPerArticle.set(j, (scoredCountPerArticle.get(j) ?? 0) + 1);
          const pInJ = partnerIndex.get(j)!.get(fromArticle)!;
          nextIndex.set(j, Math.max(nextIndex.get(j) ?? 0, pInJ + 1));
        }
        nextIndex.set(fromArticle, pos + 1);
      } else {
        if (!queuedOrScored.has(pk)) {
          queuedOrScored.add(pk);
          queue.push({ pairKey: pk, i: mi, j: mj, bgeSim });
          allPairsMap.set(pk, { i: mi, j: mj, bgeSim });
        }
        nextIndex.set(fromArticle, pos + 1);
        if (articleIndices.includes(j)) {
          const pInJ = partnerIndex.get(j)!.get(fromArticle)!;
          nextIndex.set(j, Math.max(nextIndex.get(j) ?? 0, pInJ + 1));
        }
      }
    }
  }

  // Seed: first PASS1_CANDIDATES from each article's waiting list
  for (const i of articleIndices) {
    pullCandidates(i, PASS1_CANDIDATES);
  }
  console.log(`[cluster] After BGE threshold (>= ${BGE_CANDIDATE_THRESHOLD}), adaptive seed: ${queue.length} pairs in queue, ${allPairsMap.size} total pairs (incl. cached)`);

  const CHUNK_SIZE = 64;
  let totalScored = 0;
  const scoringStartTime = Date.now();

  while (queue.length > 0) {
    const chunk = queue.splice(0, CHUNK_SIZE);
    const newPairInputs = chunk.map(({ i, j, bgeSim }) => ({
      titleA: nodes[i].scoreInput,
      titleB: nodes[j].scoreInput,
      bgeSim,
    }));
    const chunkStart = Date.now();
    const rawScoresChunk = await twoStageScore(newPairInputs);
    const chunkElapsedMs = Date.now() - chunkStart;
    totalScored += chunk.length;

    const toInsertBatch: Array<{ articleAId: string; articleBId: string; score: number }> = [];
    for (let idx = 0; idx < chunk.length; idx++) {
      const { pairKey: pk, i, j, bgeSim } = chunk[idx];
      const score = rawScoresChunk[idx] ?? 0;
      const entry = allPairsMap.get(pk)!;
      entry.score = score;
      const nodeA = nodes[i];
      const nodeB = nodes[j];
      if (nodeA.type === 'article' && nodeB.type === 'article') {
        const [idA, idB] = [nodeA.dbId, nodeB.dbId].sort() as [string, string];
        toInsertBatch.push({ articleAId: idA, articleBId: idB, score });
        edgeMap.set(edgeKey(idA, idB), score);
      }
      if (score >= EDGE_THRESHOLD) {
        edgesFound.set(i, (edgesFound.get(i) ?? 0) + 1);
        edgesFound.set(j, (edgesFound.get(j) ?? 0) + 1);
      }
      if (articleIndices.includes(i)) {
        const cur = maxScorePerArticle.get(i) ?? 0;
        maxScorePerArticle.set(i, Math.max(cur, score));
        scoredCountPerArticle.set(i, (scoredCountPerArticle.get(i) ?? 0) + 1);
      }
      if (articleIndices.includes(j)) {
        const cur = maxScorePerArticle.get(j) ?? 0;
        maxScorePerArticle.set(j, Math.max(cur, score));
        scoredCountPerArticle.set(j, (scoredCountPerArticle.get(j) ?? 0) + 1);
      }
    }
    if (toInsertBatch.length > 0) {
      await prisma.articleEdge.createMany({ data: toInsertBatch, skipDuplicates: true });
    }

    // Expansion: after each chunk. Pairs already in the queue are still scored; we only skip pulling new candidates for articles marked done (satisfied or hopeless).
    const articlesInChunk = new Set<number>();
    for (const { i, j } of chunk) {
      if (articleIndices.includes(i)) articlesInChunk.add(i);
      if (articleIndices.includes(j)) articlesInChunk.add(j);
    }
    for (const i of articlesInChunk) {
      if (done.has(i)) continue;
      if ((edgesFound.get(i) ?? 0) >= SATISFIED_EDGES) {
        done.add(i);
        continue;
      }
      if ((scoredCountPerArticle.get(i) ?? 0) >= PASS1_CANDIDATES && (maxScorePerArticle.get(i) ?? 0) < HOPELESS_THRESHOLD) {
        done.add(i);
        hopelessExitArticles.add(i);
        continue;
      }
      if ((nextIndex.get(i) ?? 0) >= MAX_CANDIDATES_TOTAL) {
        done.add(i);
        hitCeilingArticles.add(i);
        continue;
      }
      if ((edgesFound.get(i) ?? 0) < SATISFIED_EDGES && (nextIndex.get(i) ?? 0) < waitingList.get(i)!.length) {
        expandedArticles.add(i);
        pullCandidates(i, EXPANSION_BATCH);
      }
    }

    const curPairsPerSec = chunkElapsedMs > 0 ? (chunk.length * 1000) / chunkElapsedMs : 0;
    const elapsedSinceStart = (Date.now() - scoringStartTime) / 1000;
    const avgPairsPerSec = elapsedSinceStart > 0 ? totalScored / elapsedSinceStart : 0;
    process.stdout.write(
      `\r[cross-encoder] ${totalScored}/? pairs | ${curPairsPerSec.toFixed(1)} cur / ${avgPairsPerSec.toFixed(1)} avg pairs/sec | ${done.size}/${articleIndices.length} articles done`
    );
  }
  process.stdout.write('\n');

  const candidatePairs = Array.from(allPairsMap.values()).map(({ i, j, bgeSim }) => ({ i, j, bgeSim }));
  const rawScores = Array.from(allPairsMap.values()).map((p) => p.score ?? 0);

  const cachedCount = candidatePairs.length - totalScored;
  console.log(`[cluster] Edge cache: ${cachedCount} cached, ${totalScored} new pairs scored (cache key: articleAId_articleBId sorted)`);
  console.log(`[cluster] Adaptive selection: ${candidatePairs.length} candidate pairs total`);

  // BGE distribution of candidate pairs only
  const candidateBgeScores = candidatePairs.map((p) => p.bgeSim);
  console.log('[cluster] BGE distribution (candidates only, after BGE threshold + adaptive):');
  for (const [label, count] of bucketBge(candidateBgeScores)) {
    console.log(`  ${label}: ${count} pairs`);
  }

  // Satisfied in Pass 1 vs needed expansion vs hit ceiling (+ max-score stats for ceiling-hit)
  const satisfiedPass1 = articleIndices.filter((i) => (edgesFound.get(i) ?? 0) >= SATISFIED_EDGES && !expandedArticles.has(i)).length;
  const neededExpansion = expandedArticles.size;
  const hitCeiling = hitCeilingArticles.size;
  let ceilingSummary = `hit MAX_CANDIDATES_TOTAL ceiling=${hitCeiling}`;
  if (hitCeiling > 0) {
    const ceilingBestScores = [...hitCeilingArticles].map((i) => maxScorePerArticle.get(i) ?? 0);
    const avgBest = ceilingBestScores.reduce((a, b) => a + b, 0) / ceilingBestScores.length;
    const pctAboveThreshold = (ceilingBestScores.filter((s) => s >= EDGE_THRESHOLD).length / ceilingBestScores.length) * 100;
    ceilingSummary += ` (avg best score: ${avgBest.toFixed(2)}, pct with best>=EDGE_THRESHOLD: ${pctAboveThreshold.toFixed(0)}%)`;
  }
  console.log(`[cluster] Articles: satisfied in Pass 1 (no expansion)=${satisfiedPass1}, needed expansion=${neededExpansion}, ${ceilingSummary}`);
  if (hopelessExitArticles.size > 0) {
    console.log(`[cluster] Expansion saved: ${hopelessExitArticles.size} articles that would have hit ceiling (Best < ${HOPELESS_THRESHOLD})`);
  }

  // Cross-encoder score distribution
  const ceBuckets: [string, number][] = [
    ['0.00-0.10', 0],
    ['0.10-0.20', 0],
    ['0.20-0.30', 0],
    ['0.30-0.40', 0],
    ['0.40-0.50', 0],
    ['0.50-0.60', 0],
    ['0.60-0.70', 0],
    ['0.70-0.80', 0],
    ['0.80-0.90', 0],
    ['0.90-1.00', 0],
  ];
  let pairsAboveEdgeThreshold = 0;
  for (const s of rawScores) {
    const idx = Math.min(Math.floor(s * 10), 9);
    ceBuckets[idx][1]++;
    if (s >= EDGE_THRESHOLD) pairsAboveEdgeThreshold++;
  }
  console.log('[cluster] Cross-encoder distribution (candidates, cached + new):');
  for (const [label, count] of ceBuckets) {
    console.log(`  ${label}: ${count} pairs`);
  }
  console.log(`[cluster] After EDGE_THRESHOLD (>= ${EDGE_THRESHOLD}): ${pairsAboveEdgeThreshold} pairs above threshold (before heuristics)`);

  // Heuristics (incl. time gate) applied at graph-build for every pair — cached or new.
  let vetoedByHeuristics = 0;
  for (let k = 0; k < candidatePairs.length; k++) {
    const { i, j } = candidatePairs[k];
    const nodeA = nodes[i];
    const nodeB = nodes[j];
    const score = rawScores[k];
    const finalScore = applyHeuristics(score, nodeA.title, nodeB.title, nodeA.createdAt, nodeB.createdAt);

    if (finalScore <= 0 || finalScore < EDGE_THRESHOLD) {
      vetoedByHeuristics++;
      continue;
    }

    graph.addEdge(nodeA.nodeKey, nodeB.nodeKey, { weight: finalScore });
    edgeCount++;
  }

  console.log(`[cluster] After heuristics: vetoed ${vetoedByHeuristics} pairs, ${edgeCount} edges added to graph`);
  STEP_LOG('Build graph', Date.now() - graphStart, {
    nodes: graph.order, edges: edgeCount, candidates: candidatePairs.length, vetoedByHeuristics,
  });

  if (edgeCount === 0) return;

  // 5. Louvain -------------------------------------------------------------
  const louvainStart = Date.now();
  const communities = louvain(graph, { getEdgeWeight: 'weight', resolution: LOUVAIN_RESOLUTION });

  const nodeIndexMap = new Map(nodes.map((n, i) => [n.nodeKey, i]));
  const commMap = new Map<number, ClusterNode[]>();
  
  for (const node of nodes) {
    const commId = communities[node.nodeKey];
    if (commId === undefined) continue;
    if (!commMap.has(commId)) commMap.set(commId, []);
    commMap.get(commId)!.push(node);
  }

  const assignedKeys = new Set(Object.keys(communities));
  for (const node of nodes) {
    if (!assignedKeys.has(node.nodeKey)) {
      const isolatedId = -(nodeIndexMap.get(node.nodeKey)! + 1);
      commMap.set(isolatedId, [node]);
    }
  }

  STEP_LOG('Louvain', Date.now() - louvainStart, { communities: commMap.size });

  // 6. Resolution + batched DB writes --------------------------------------
  let linked = 0;
  let created = 0;
  const writableCount = Array.from(commMap.entries()).filter(([_, commNodes]) => {
    const articleNodes = commNodes.filter((n) => n.type === 'article');
    const storyNodes = commNodes.filter((n) => n.type === 'story');
    return articleNodes.length > 0 && (storyNodes.length > 0 || articleNodes.length >= 2);
  }).length;
  
  const dbWriteStart = Date.now();
  let savedIndex = 0;

  console.log('\n── Clustering Results ──');

  for (const [commId, commNodes] of commMap.entries()) {
    const storyNodes = commNodes.filter((n) => n.type === 'story');
    let articleNodes = commNodes.filter((n) => n.type === 'article');

    if (articleNodes.length === 0) continue;

    // Cap community size: keep top MAX_COMMUNITY_SIZE by similarity to centroid
    if (articleNodes.length > MAX_COMMUNITY_SIZE) {
      const total = articleNodes.length;
      const dim = articleNodes[0].embedding.length;
      const avgEmb = new Float32Array(dim);
      for (const a of articleNodes) for (let d = 0; d < dim; d++) avgEmb[d] += a.embedding[d];
      for (let d = 0; d < dim; d++) avgEmb[d] /= articleNodes.length;
      let norm = 0;
      for (let d = 0; d < dim; d++) norm += avgEmb[d] * avgEmb[d];
      if (norm > 0) {
        norm = Math.sqrt(norm);
        for (let d = 0; d < dim; d++) avgEmb[d] /= norm;
      }
      articleNodes = [...articleNodes]
        .map((a) => ({ node: a, sim: cosineSimilarityTyped(a.embedding, avgEmb) }))
        .sort((x, y) => y.sim - x.sim)
        .slice(0, MAX_COMMUNITY_SIZE)
        .map((x) => x.node);
      console.log(`[cluster] Community ${commId}: ${total} articles, capped to top ${MAX_COMMUNITY_SIZE} by similarity`);
    }
    // ------------------------------------------------------------------------------------------

    if (storyNodes.length > 0) {
      savedIndex++;
      const anchor = [...storyNodes].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
      const allInComm = [...articleNodes, ...storyNodes];

      await batchLinkArticlesToStory(
        articleNodes.map((a) => ({
          articleId: a.dbId, storyId: anchor.dbId,
          score: maxEdgeWeightToCommunity(a, allInComm, graph),
        }))
      );
      linked += articleNodes.length;
      process.stdout.write(`\r[cluster] Writing to DB: ${savedIndex}/${writableCount} stories`);
      console.log(`\n[LINKED → STORY] "${anchor.title}"`);
      for (const a of articleNodes) {
        console.log(`  - [${a.sourceName}] "${a.title}"`);
      }
      const edges = getEdgesInCommunity(allInComm, graph);
      if (edges.length > 0) {
        console.log('  Graph connections (cross-encoder / BGE edges):');
        for (const { a, b, weight } of edges) {
          const labelA = a.type === 'story' ? `[story] ${a.title}` : `[${a.sourceName}] ${a.title}`;
          const labelB = b.type === 'story' ? `[story] ${b.title}` : `[${b.sourceName}] ${b.title}`;
          console.log(`    ${labelA} <-> ${labelB}  weight=${weight.toFixed(3)}`);
        }
      } else {
        console.log('  (no direct edges in graph between these nodes)');
      }

    } else if (articleNodes.length >= 2) {
      savedIndex++;
      const dim = articleNodes[0].embedding.length;
      const avgEmb = new Float32Array(dim);
      for (const a of articleNodes) for (let d = 0; d < dim; d++) avgEmb[d] += a.embedding[d];
      for (let d = 0; d < dim; d++) avgEmb[d] /= articleNodes.length;

      let norm = 0;
      for (let d = 0; d < dim; d++) norm += avgEmb[d] * avgEmb[d];
      norm = Math.sqrt(norm);
      if (norm > 0) for (let d = 0; d < dim; d++) avgEmb[d] /= norm;

      let seedArticle = articleNodes[0];
      let maxDegree = -1;
      for (const a of articleNodes) {
        const deg = graph.degree(a.nodeKey);
        if (deg > maxDegree) { maxDegree = deg; seedArticle = a; }
      }

      let story: { id: string; title: string };
      const since48hStory = new Date(Date.now() - STORY_LOOKBACK_HOURS * 3_600_000);
      const linkedStoryIds = new Set(
        (await prisma.article.findMany({ where: { story_id: { not: null } }, select: { story_id: true } }))
          .map((r) => r.story_id as string)
      );
      const orphanedStories = await prisma.story.findMany({
        where: {
          lastActivityAt: { gte: since48hStory },
          id: { notIn: [...linkedStoryIds] },
          embedding: { not: Prisma.DbNull },
        },
        select: { id: true, title: true, embedding: true },
      });
      if (orphanedStories.length > 0) {
        console.log(`[cluster] Found ${orphanedStories.length} orphaned stories for potential ID reuse`);
      }

      let bestSim = 0;
      let bestStory: { id: string; title: string } | null = null;
      for (const s of orphanedStories) {
        const emb = Array.isArray(s.embedding) ? (s.embedding as number[]) : null;
        if (!emb) continue;
        const sim = cosineSimilarityTyped(avgEmb, l2NormalizeToFloat32Array(emb));
        if (sim > bestSim) {
          bestSim = sim;
          bestStory = { id: s.id, title: s.title };
        }
      }

      if (bestStory && bestSim > STORY_CENTROID_REUSE) {
        await prisma.story.update({
          where: { id: bestStory.id },
          data: { title: seedArticle.title, embedding: Array.from(avgEmb), centroidMatch: bestSim },
        });
        story = { id: bestStory.id, title: seedArticle.title };
        console.log(`[cluster] Reused story ID ${story.id} (centroid match: ${bestSim.toFixed(3)})`);
      } else {
        const created = await prisma.story.create({
          data: { title: seedArticle.title, embedding: Array.from(avgEmb) },
        });
        story = { id: created.id, title: created.title };
      }

      const allInComm = articleNodes; // no story node in community for new story
      await batchLinkArticlesToStory(
        articleNodes.map((a) => ({
          articleId: a.dbId,
          storyId: story.id,
          score: maxEdgeWeightToCommunity(a, allInComm, graph),
        }))
      );
      linked += articleNodes.length;
      if (!bestStory || bestSim <= STORY_CENTROID_REUSE) created++;
      process.stdout.write(`\r[cluster] Writing to DB: ${savedIndex}/${writableCount} stories`);
      console.log(`\n[NEW STORY] "${story.title}"`);
      for (const a of articleNodes) {
        console.log(`  - [${a.sourceName}] "${a.title}"`);
      }
      const edges = getEdgesInCommunity(articleNodes, graph);
      if (edges.length > 0) {
        console.log('  Graph connections (cross-encoder / BGE edges):');
        for (const { a, b, weight } of edges) {
          console.log(`    [${a.sourceName}] ${a.title} <-> [${b.sourceName}] ${b.title}  weight=${weight.toFixed(3)}`);
        }
      } else {
        console.log('  (no direct edges in graph between these nodes)');
      }
    }
  }
  process.stdout.write('\n');

  STEP_LOG('DB writes complete', Date.now() - dbWriteStart, { storiesWritten: savedIndex, articlesLinked: linked, newStoriesCreated: created });
  console.log(`\n── Summary: ${linked} articles linked, ${created} new stories created ──`);
  STEP_LOG('Total run', Date.now() - runStart, { linked, created });
}