import 'dotenv/config';
import { UndirectedGraph } from 'graphology';
import louvain from 'graphology-communities-louvain';
import { prisma } from '../../../../../packages/db/src';
import { logger } from '../logger';
import { cosineSimilarityTyped } from './matcher';
import { embedArticleBatch, preloadModel } from './embeddings';
import { hasLocationConflict, hasPeopleConflict, entityOverlapScore } from './entity-extractor';

// ---------------------------------------------------------------------------
// Tunable config — adjust these based on benchmark results, not guesswork
// ---------------------------------------------------------------------------
export const CLUSTERING_CONFIG = {
  // Minimum final score to draw an edge between two nodes
  EDGE_THRESHOLD: 0.88,

  // Time decay constant in hours.
  // Lower = more aggressive separation by time.
  // 3  → articles 2h apart get 51% weight, 6h apart get 13%
  // 36 → articles 2h apart get 95% weight, 6h apart get 85% (old behavior)
  TIME_DECAY_HOURS: 3,

  // Hard veto: if both articles have detected locations and they don't match,
  // skip the edge entirely regardless of similarity score.
  USE_LOCATION_VETO: true,

  // Soft penalty: if both articles mention different people, multiply score by this.
  // 1.0 = disabled, 0.7 = 30% penalty
  PEOPLE_CONFLICT_PENALTY: 0.7,

  // Bonus for shared entities (locations + people + orgs).
  // Added to final score: finalScore += entityOverlap * this value
  ENTITY_OVERLAP_BOOST: 0.08,

  // How far back to look for unlinked articles
  ARTICLE_LOOKBACK_HOURS: 24,

  // How far back to look for anchor stories
  STORY_LOOKBACK_HOURS: 48,

  // Louvain resolution — higher = more smaller clusters, lower = fewer bigger clusters
  // 1.0 is standard. Try 1.2 if clusters are too big, 0.8 if too fragmented.
  LOUVAIN_RESOLUTION: 1.0,
} as const;

// Keep this export so other files that import EDGE_WEIGHT_THRESHOLD don't break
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
}

// ---------------------------------------------------------------------------
// Edge score computation
// ---------------------------------------------------------------------------

/**
 * Compute the final edge weight between two nodes.
 * Returns null if the edge should be vetoed entirely.
 */
function computeEdgeScore(
  nodeA: ClusterNode,
  nodeB: ClusterNode,
): number | null {
  // 1. Base cosine similarity
  let score = cosineSimilarityTyped(nodeA.embedding, nodeB.embedding);

  // 2. Time decay — aggressive by default
  const hoursDiff =
    Math.abs(nodeA.createdAt.getTime() - nodeB.createdAt.getTime()) /
    (60 * 60 * 1000);
  const timeWeight = Math.exp(-hoursDiff / CLUSTERING_CONFIG.TIME_DECAY_HOURS);
  score = score * timeWeight;

  // 3. Hard veto: location conflict
  if (CLUSTERING_CONFIG.USE_LOCATION_VETO) {
    if (hasLocationConflict(nodeA.title, nodeB.title)) {
      return null;
    }
  }

  // 4. Soft penalty: people conflict
  if (hasPeopleConflict(nodeA.title, nodeB.title)) {
    score = score * CLUSTERING_CONFIG.PEOPLE_CONFLICT_PENALTY;
  }

  // 5. Entity overlap boost
  const overlap = entityOverlapScore(nodeA.title, nodeB.title);
  score = score + overlap * CLUSTERING_CONFIG.ENTITY_OVERLAP_BOOST;

  // 6. Threshold check
  if (score < CLUSTERING_CONFIG.EDGE_THRESHOLD) {
    return null;
  }

  return Math.min(1, score);
}

// ---------------------------------------------------------------------------
// Main export
// ---------------------------------------------------------------------------

export async function runGraphClustering(): Promise<void> {
  logger.info({ config: CLUSTERING_CONFIG }, 'Graph clustering: starting');
  await preloadModel();

  const since24h = new Date(Date.now() - CLUSTERING_CONFIG.ARTICLE_LOOKBACK_HOURS * 3_600_000);
  const since48h = new Date(Date.now() - CLUSTERING_CONFIG.STORY_LOOKBACK_HOURS * 3_600_000);

  // 1. Fetch nodes ---------------------------------------------------------

  const rawArticles = await prisma.article.findMany({
    where: { story_id: null, created_at: { gte: since24h } },
    select: { id: true, title: true, content_plain: true, embedding: true, created_at: true },
  });

  const rawStories = await prisma.story.findMany({
    where: { createdAt: { gte: since48h } },
    select: { id: true, title: true, embedding: true, createdAt: true },
  });

  logger.info(
    { unlinkedArticles: rawArticles.length, anchorStories: rawStories.length },
    'Nodes fetched',
  );

  if (rawArticles.length === 0) {
    logger.info('No unlinked articles found; nothing to cluster');
    return;
  }

  // 2. Ensure embeddings ---------------------------------------------------

  const nodes: ClusterNode[] = [];
  type ArticleRow = (typeof rawArticles)[number];
  type StoryRow = (typeof rawStories)[number];

  const articlesNeedingEmbedding = rawArticles.filter(
    (a: ArticleRow) => !a.embedding || !Array.isArray(a.embedding)
  );
  const newEmbeddingsById = new Map<string, number[]>();

  if (articlesNeedingEmbedding.length > 0) {
    logger.info(
      { count: articlesNeedingEmbedding.length },
      'Batch-generating missing article embeddings'
    );
    const batchInputs = articlesNeedingEmbedding.map((a: ArticleRow) => ({
      title: a.title,
      content: a.content_plain ?? '',
    }));
    const batchEmbs = await embedArticleBatch(batchInputs);
    for (let i = 0; i < articlesNeedingEmbedding.length; i++) {
      const a = articlesNeedingEmbedding[i];
      const emb = batchEmbs[i];
      newEmbeddingsById.set(a.id, emb);
      await prisma.article.update({ where: { id: a.id }, data: { embedding: emb } });
    }
  }

  for (const a of rawArticles) {
    const emb =
      (a.embedding as number[] | null) && Array.isArray(a.embedding)
        ? (a.embedding as number[])
        : newEmbeddingsById.get(a.id);
    if (!emb) continue;
    nodes.push({
      nodeKey: `article:${a.id}`,
      type: 'article',
      dbId: a.id,
      title: a.title,
      embedding: new Float32Array(emb),
      createdAt: a.created_at,
    });
  }

  const storiesNeedingEmbedding = rawStories.filter(
    (s: StoryRow) => !s.embedding || !Array.isArray(s.embedding)
  );
  const newStoryEmbeddingsById = new Map<string, number[]>();

  if (storiesNeedingEmbedding.length > 0) {
    logger.info(
      { count: storiesNeedingEmbedding.length },
      'Batch-generating missing story embeddings'
    );
    const batchInputs = storiesNeedingEmbedding.map((s: StoryRow) => ({
      title: s.title,
      content: '',
    }));
    const batchEmbs = await embedArticleBatch(batchInputs);
    for (let i = 0; i < storiesNeedingEmbedding.length; i++) {
      const s = storiesNeedingEmbedding[i];
      const emb = batchEmbs[i];
      newStoryEmbeddingsById.set(s.id, emb);
      await prisma.story.update({ where: { id: s.id }, data: { embedding: emb } });
    }
  }

  for (const s of rawStories) {
    const emb =
      (s.embedding as number[] | null) && Array.isArray(s.embedding)
        ? (s.embedding as number[])
        : newStoryEmbeddingsById.get(s.id);
    if (!emb) continue;
    nodes.push({
      nodeKey: `story:${s.id}`,
      type: 'story',
      dbId: s.id,
      title: s.title,
      embedding: new Float32Array(emb),
      createdAt: s.createdAt,
    });
  }

  // 3. Build graph ---------------------------------------------------------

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
        if (hasLocationConflict(nodes[i].title, nodes[j].title)) {
          vetoedByLocation++;
        } else {
          vetoedByThreshold++;
        }
        continue;
      }

      graph.addEdge(nodes[i].nodeKey, nodes[j].nodeKey, { weight: finalScore });
      edgeCount++;
    }
  }

  logger.info(
    { nodes: graph.order, edges: edgeCount, vetoedByLocation, vetoedByThreshold },
    'Graph built'
  );

  console.log(`\n── Graph built: ${graph.order} nodes, ${edgeCount} edges ──`);
  console.log(`   Vetoed by location conflict: ${vetoedByLocation}`);
  console.log(`   Vetoed by threshold: ${vetoedByThreshold}`);

  if (edgeCount === 0) {
    logger.info('No edges above threshold; no clusters to form');
    return;
  }

  // 4. Louvain community detection -----------------------------------------

  const communities = louvain(graph, {
    getEdgeWeight: 'weight',
    resolution: CLUSTERING_CONFIG.LOUVAIN_RESOLUTION,
  });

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
      const isolatedId = -(nodes.indexOf(node) + 1);
      commMap.set(isolatedId, [node]);
    }
  }

  logger.info({ communities: commMap.size }, 'Louvain communities resolved');

  // 5. Resolution logic ----------------------------------------------------

  let linked = 0;
  let created = 0;

  console.log('\n── Clustering Results ──');

  for (const [commId, commNodes] of commMap.entries()) {
    const storyNodes = commNodes.filter((n) => n.type === 'story');
    const articleNodes = commNodes.filter((n) => n.type === 'article');

    if (articleNodes.length === 0) continue;

    if (storyNodes.length > 0) {
      // Scenario A: anchor story exists — pick newest
      const anchor = [...storyNodes].sort(
        (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
      )[0];

      for (const article of articleNodes) {
        const score = graph.hasEdge(article.nodeKey, anchor.nodeKey)
          ? graph.getEdgeAttribute(article.nodeKey, anchor.nodeKey, 'weight')
          : 0;

        await prisma.article.update({
          where: { id: article.dbId },
          data: {
            story_id: anchor.dbId,
            story_similarity_score: Math.round(score * 100) / 100,
          },
        });
        linked++;
      }

      console.log(`\n[LINKED → STORY] "${anchor.title}"`);
      for (const a of articleNodes) {
        console.log(`  - "${a.title}"`);
      }

      logger.info(
        { community: commId, storyId: anchor.dbId, articlesLinked: articleNodes.length },
        'Scenario A: linked articles to anchor story',
      );

    } else if (articleNodes.length >= 2) {
      // Scenario B: new story — average + renormalize embeddings
      const dim = articleNodes[0].embedding.length;
      const avgEmb = new Float32Array(dim);
      for (const a of articleNodes) {
        for (let d = 0; d < dim; d++) avgEmb[d] += a.embedding[d];
      }
      for (let d = 0; d < dim; d++) avgEmb[d] /= articleNodes.length;
      let norm = 0;
      for (let d = 0; d < dim; d++) norm += avgEmb[d] * avgEmb[d];
      norm = Math.sqrt(norm);
      if (norm > 0) {
        for (let d = 0; d < dim; d++) avgEmb[d] /= norm;
      }
      const normalizedAvg = Array.from(avgEmb);

      // Seed title = article with most graph connections
      let seedArticle = articleNodes[0];
      let maxDegree = -1;
      for (const a of articleNodes) {
        const deg = graph.degree(a.nodeKey);
        if (deg > maxDegree) {
          maxDegree = deg;
          seedArticle = a;
        }
      }

      const story = await prisma.story.create({
        data: { title: seedArticle.title, embedding: normalizedAvg },
      });

      for (const article of articleNodes) {
        const score = graph.hasEdge(article.nodeKey, seedArticle.nodeKey)
          ? graph.getEdgeAttribute(article.nodeKey, seedArticle.nodeKey, 'weight')
          : 0;

        await prisma.article.update({
          where: { id: article.dbId },
          data: {
            story_id: story.id,
            story_similarity_score: Math.round(score * 100) / 100,
          },
        });
      }

      linked += articleNodes.length;
      created++;

      console.log(`\n[NEW STORY] "${story.title}"`);
      for (const a of articleNodes) {
        console.log(`  - "${a.title}"`);
      }

      logger.info(
        {
          community: commId,
          storyId: story.id,
          storyTitle: story.title,
          articlesLinked: articleNodes.length,
        },
        'Scenario B: created new story',
      );

    } else {
      // Scenario C: single orphan — leave story_id null
      logger.info(
        { community: commId, articleId: articleNodes[0].dbId, title: articleNodes[0].title },
        'Scenario C: orphan article',
      );
    }
  }

  console.log(`\n── Summary: ${linked} articles linked, ${created} new stories created ──`);
  logger.info({ linked, storiesCreated: created }, 'Graph clustering complete');
}