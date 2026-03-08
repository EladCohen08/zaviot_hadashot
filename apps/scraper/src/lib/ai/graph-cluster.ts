import 'dotenv/config';
import { UndirectedGraph } from 'graphology';
import louvain from 'graphology-communities-louvain';
import { prisma } from '../../../../../packages/db/src';
import { logger } from '../logger';
import { cosineSimilarityTyped } from './matcher';
import { embedArticleBatch, preloadModel } from './embeddings';
import {
  extractEntities,
  type ExtractedEntities,
} from './entity-extractor';

// ---------------------------------------------------------------------------
// Tunable config
// ---------------------------------------------------------------------------
export const CLUSTERING_CONFIG = {
  EDGE_THRESHOLD: parseFloat(process.env.EDGE_THRESHOLD || '0.96'),
  TIME_DECAY_HOURS: 3,
  USE_LOCATION_VETO: true,
  PEOPLE_CONFLICT_PENALTY: 0.7,
  ENTITY_OVERLAP_BOOST: 0.08,
  ARTICLE_LOOKBACK_HOURS: 24,
  STORY_LOOKBACK_HOURS: 48,
  LOUVAIN_RESOLUTION: 1.0,
} as const;

export const EDGE_WEIGHT_THRESHOLD = CLUSTERING_CONFIG.EDGE_THRESHOLD;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
type NodeType = 'article' | 'story';

interface ClusterNode {
  nodeKey: string;
  type: NodeType;
  dbId: string;
  title: string;
  embedding: Float32Array;
  createdAt: Date;
  entities: ExtractedEntities; // pre-extracted once, never recomputed
}

// ---------------------------------------------------------------------------
// Edge score — zero extractEntities calls inside hot loop
// ---------------------------------------------------------------------------
function computeEdgeScore(nodeA: ClusterNode, nodeB: ClusterNode): number | null {
  let score = cosineSimilarityTyped(nodeA.embedding, nodeB.embedding);

  // Time decay
  const hoursDiff =
    Math.abs(nodeA.createdAt.getTime() - nodeB.createdAt.getTime()) / 3_600_000;
  score *= Math.exp(-hoursDiff / CLUSTERING_CONFIG.TIME_DECAY_HOURS);

  // Hard veto: location conflict
  if (CLUSTERING_CONFIG.USE_LOCATION_VETO) {
    const locA = nodeA.entities.canonicalLocations;
    const locB = nodeB.entities.canonicalLocations;
    if (locA.length > 0 && locB.length > 0) {
      const setA = new Set(locA);
      if (!locB.some((l) => setA.has(l))) return null;
    }
  }

  // Soft penalty: people conflict
  const pplA = nodeA.entities.people;
  const pplB = nodeB.entities.people;
  if (pplA.length > 0 && pplB.length > 0) {
    const setA = new Set(pplA);
    if (!pplB.some((p) => setA.has(p))) {
      score *= CLUSTERING_CONFIG.PEOPLE_CONFLICT_PENALTY;
    }
  }

  // Entity overlap boost — inline Jaccard, no extra function call
  const allA = new Set([
    ...nodeA.entities.canonicalLocations,
    ...nodeA.entities.people,
    ...nodeA.entities.organizations,
  ]);
  const allB = new Set([
    ...nodeB.entities.canonicalLocations,
    ...nodeB.entities.people,
    ...nodeB.entities.organizations,
  ]);

  let overlap = 0.5;
  if (allA.size > 0 || allB.size > 0) {
    if (allA.size === 0 || allB.size === 0) {
      overlap = 0.3;
    } else {
      let shared = 0;
      for (const e of allA) if (allB.has(e)) shared++;
      overlap = shared / new Set([...allA, ...allB]).size;
    }
  }
  score += overlap * CLUSTERING_CONFIG.ENTITY_OVERLAP_BOOST;

  if (score < CLUSTERING_CONFIG.EDGE_THRESHOLD) return null;
  return Math.min(1, score);
}

// ---------------------------------------------------------------------------
// Batch DB helpers — concurrent instead of sequential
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
  // Group by storyId + rounded score so we can use updateMany
  const groups = new Map<string, { storyId: string; score: number; ids: string[] }>();
  for (const { articleId, storyId, score } of links) {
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
  logger.info({ config: CLUSTERING_CONFIG }, 'Graph clustering: starting');
  await preloadModel();

  const since24h = new Date(
    Date.now() - CLUSTERING_CONFIG.ARTICLE_LOOKBACK_HOURS * 3_600_000
  );
  const since48h = new Date(
    Date.now() - CLUSTERING_CONFIG.STORY_LOOKBACK_HOURS * 3_600_000
  );

  // 1. Fetch ---------------------------------------------------------------
  const fetchStart = Date.now();
  const rawArticles = await prisma.article.findMany({
    where: { story_id: null, published_at: { gte: since24h } },
    orderBy: { published_at: 'desc' },
    select: {
      id: true,
      title: true,
      published_at: true,
      embedding: true,
    },
  });

  const rawStories = await prisma.story.findMany({
    where: { createdAt: { gte: since48h } },
    select: { id: true, title: true, embedding: true, createdAt: true },
  });

  STEP_LOG('Fetch articles/stories from DB', Date.now() - fetchStart, {
    articles: rawArticles.length,
    stories: rawStories.length,
  });
  logger.info(
    { unlinkedArticles: rawArticles.length, anchorStories: rawStories.length },
    'Nodes fetched'
  );

  if (rawArticles.length === 0) {
    logger.info('No unlinked articles found; nothing to cluster');
    return;
  }

  // 2. Generate missing embeddings — save concurrently ----------------------
  type ArticleRow = (typeof rawArticles)[number];
  type StoryRow = (typeof rawStories)[number];

  const articlesNeedingEmbedding = rawArticles.filter(
    (a: ArticleRow) => !a.embedding || !Array.isArray(a.embedding)
  );
  const newArticleEmbeddings = new Map<string, number[]>();
  const embedTotalStart = Date.now();

  if (articlesNeedingEmbedding.length > 0) {
    logger.info({ count: articlesNeedingEmbedding.length }, 'Batch-generating article embeddings');
    const total = articlesNeedingEmbedding.length;
    const pairs: Array<{ id: string; embedding: number[] }> = [];
    const BATCH = 50;
    for (let offset = 0; offset < total; offset += BATCH) {
      const chunk = articlesNeedingEmbedding.slice(offset, offset + BATCH);
      const batchEmbs = await embedArticleBatch(
        chunk.map((a: ArticleRow) => ({ title: a.title, content: '' }))
      );
      for (let i = 0; i < chunk.length; i++) {
        newArticleEmbeddings.set(chunk[i].id, batchEmbs[i]);
        pairs.push({ id: chunk[i].id, embedding: batchEmbs[i] });
      }
      const done = Math.min(offset + BATCH, total);
      console.log(`[STEP] Embedding ${done}/${total} (articles)...`);
    }
    await batchSaveEmbeddings('article', pairs);
  }

  const storiesNeedingEmbedding = rawStories.filter(
    (s: StoryRow) => !s.embedding || !Array.isArray(s.embedding)
  );
  const newStoryEmbeddings = new Map<string, number[]>();

  if (storiesNeedingEmbedding.length > 0) {
    logger.info({ count: storiesNeedingEmbedding.length }, 'Batch-generating story embeddings');
    const total = storiesNeedingEmbedding.length;
    const pairs: Array<{ id: string; embedding: number[] }> = [];
    const BATCH = 50;
    for (let offset = 0; offset < total; offset += BATCH) {
      const chunk = storiesNeedingEmbedding.slice(offset, offset + BATCH);
      const batchEmbs = await embedArticleBatch(
        chunk.map((s: StoryRow) => ({ title: s.title, content: '' }))
      );
      for (let i = 0; i < chunk.length; i++) {
        newStoryEmbeddings.set(chunk[i].id, batchEmbs[i]);
        pairs.push({ id: chunk[i].id, embedding: batchEmbs[i] });
      }
      const done = Math.min(offset + BATCH, total);
      console.log(`[STEP] Embedding ${done}/${total} (stories)...`);
    }
    await batchSaveEmbeddings('story', pairs);
  }

  const embedTotalMs = Date.now() - embedTotalStart;
  const totalEmbedded =
    articlesNeedingEmbedding.length + storiesNeedingEmbedding.length;
  if (totalEmbedded > 0) {
    STEP_LOG('Embedding generation complete', embedTotalMs, {
      articlesEmbedded: articlesNeedingEmbedding.length,
      storiesEmbedded: storiesNeedingEmbedding.length,
      total: totalEmbedded,
    });
  }

  // 3. Build nodes — extractEntities ONCE per node -------------------------
  const nodes: ClusterNode[] = [];

  for (const a of rawArticles) {
    const emb = Array.isArray(a.embedding)
      ? (a.embedding as number[])
      : newArticleEmbeddings.get(a.id);
    if (!emb) continue;
    nodes.push({
      nodeKey: `article:${a.id}`,
      type: 'article',
      dbId: a.id,
      title: a.title,
      embedding: new Float32Array(emb),
      createdAt: a.published_at ?? new Date(0),
      entities: extractEntities(a.title),
    });
  }

  for (const s of rawStories) {
    const emb = Array.isArray(s.embedding)
      ? (s.embedding as number[])
      : newStoryEmbeddings.get(s.id);
    if (!emb) continue;
    nodes.push({
      nodeKey: `story:${s.id}`,
      type: 'story',
      dbId: s.id,
      title: s.title,
      embedding: new Float32Array(emb),
      createdAt: s.createdAt,
      entities: extractEntities(s.title),
    });
  }

  // 4. Build graph ---------------------------------------------------------
  const graphStart = Date.now();
  const graph = new UndirectedGraph<
    { type: NodeType; dbId: string; title: string },
    { weight: number }
  >();

  for (const node of nodes) {
    graph.addNode(node.nodeKey, { type: node.type, dbId: node.dbId, title: node.title });
  }

  let edgeCount = 0;
  let vetoedByLocation = 0;
  let vetoedByThreshold = 0;

  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const finalScore = computeEdgeScore(nodes[i], nodes[j]);
      if (finalScore === null) {
        // Determine veto reason
        const locA = nodes[i].entities.canonicalLocations;
        const locB = nodes[j].entities.canonicalLocations;
        if (locA.length > 0 && locB.length > 0) {
          const setA = new Set(locA);
          if (!locB.some((l) => setA.has(l))) { vetoedByLocation++; continue; }
        }
        vetoedByThreshold++;
        continue;
      }
      graph.addEdge(nodes[i].nodeKey, nodes[j].nodeKey, { weight: finalScore });
      edgeCount++;
    }
  }

  STEP_LOG('Build graph', Date.now() - graphStart, {
    nodes: graph.order,
    edges: edgeCount,
    vetoedByLocation,
    vetoedByThreshold,
  });
  logger.info({ nodes: graph.order, edges: edgeCount, vetoedByLocation, vetoedByThreshold }, 'Graph built');

  if (edgeCount === 0) {
    logger.info('No edges above threshold; no clusters to form');
    return;
  }

  // 5. Louvain -------------------------------------------------------------
  const louvainStart = Date.now();
  const communities = louvain(graph, {
    getEdgeWeight: 'weight',
    resolution: CLUSTERING_CONFIG.LOUVAIN_RESOLUTION,
  });

  // O(1) index map — replaces O(n²) nodes.indexOf() inside loop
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
  logger.info({ communities: commMap.size }, 'Louvain communities resolved');

  // 6. Resolution + batched DB writes --------------------------------------
  let linked = 0;
  let created = 0;
  const writableCount = Array.from(commMap.entries()).filter(
    ([_, commNodes]) => {
      const articleNodes = commNodes.filter((n) => n.type === 'article');
      const storyNodes = commNodes.filter((n) => n.type === 'story');
      return articleNodes.length > 0 && (storyNodes.length > 0 || articleNodes.length >= 2);
    }
  ).length;
  const dbWriteStart = Date.now();
  let savedIndex = 0;

  console.log('\n── Clustering Results ──');

  for (const [commId, commNodes] of commMap.entries()) {
    const storyNodes = commNodes.filter((n) => n.type === 'story');
    const articleNodes = commNodes.filter((n) => n.type === 'article');

    if (articleNodes.length === 0) continue;

    if (storyNodes.length > 0) {
      // Scenario A: anchor story exists
      savedIndex++;
      console.log(`[STEP] Saving story ${savedIndex}/${writableCount}...`);
      const anchor = [...storyNodes].sort(
        (a, b) => b.createdAt.getTime() - a.createdAt.getTime()
      )[0];

      await batchLinkArticlesToStory(
        articleNodes.map((a) => ({
          articleId: a.dbId,
          storyId: anchor.dbId,
          score: graph.hasEdge(a.nodeKey, anchor.nodeKey)
            ? graph.getEdgeAttribute(a.nodeKey, anchor.nodeKey, 'weight')
            : 0,
        }))
      );
      linked += articleNodes.length;

      console.log(`\n[LINKED → STORY] "${anchor.title}"`);
      for (const a of articleNodes) console.log(`  - "${a.title}"`);
      logger.info({ community: commId, storyId: anchor.dbId, articlesLinked: articleNodes.length }, 'Scenario A');

    } else if (articleNodes.length >= 2) {
      // Scenario B: new story
      savedIndex++;
      console.log(`[STEP] Saving story ${savedIndex}/${writableCount}...`);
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

      const story = await prisma.story.create({
        data: { title: seedArticle.title, embedding: Array.from(avgEmb) },
      });

      await batchLinkArticlesToStory(
        articleNodes.map((a) => ({
          articleId: a.dbId,
          storyId: story.id,
          score: graph.hasEdge(a.nodeKey, seedArticle.nodeKey)
            ? graph.getEdgeAttribute(a.nodeKey, seedArticle.nodeKey, 'weight')
            : 0,
        }))
      );
      linked += articleNodes.length;
      created++;

      console.log(`\n[NEW STORY] "${story.title}"`);
      for (const a of articleNodes) console.log(`  - "${a.title}"`);
      logger.info({ community: commId, storyId: story.id, storyTitle: story.title, articlesLinked: articleNodes.length }, 'Scenario B');

    } else {
      logger.info({ community: commId, articleId: articleNodes[0].dbId, title: articleNodes[0].title }, 'Scenario C: orphan');
    }
  }

  const dbWriteMs = Date.now() - dbWriteStart;
  STEP_LOG('DB writes complete', dbWriteMs, {
    storiesWritten: savedIndex,
    articlesLinked: linked,
    newStoriesCreated: created,
  });
  console.log(`\n── Summary: ${linked} articles linked, ${created} new stories created ──`);
  logger.info({ linked, storiesCreated: created }, 'Graph clustering complete');

  STEP_LOG('Total run', Date.now() - runStart, { linked, created });
}