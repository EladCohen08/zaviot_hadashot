import 'dotenv/config';
import { UndirectedGraph } from 'graphology';
import louvain from 'graphology-communities-louvain';
import { prisma } from '../../../../../packages/db/src';
import { logger } from '../logger';
import { cosineSimilarityTyped } from './matcher';
import { embedArticleBatch, preloadModel } from './embeddings';

export const EDGE_WEIGHT_THRESHOLD = 0.92; // minimum (time-decayed) similarity to draw an edge
const ARTICLE_LOOKBACK_HOURS = 24;
const STORY_LOOKBACK_HOURS = 48;

type NodeType = 'article' | 'story';

interface ClusterNode {
  nodeKey: string;
  type: NodeType;
  dbId: string;
  title: string;
  embedding: Float32Array; // pre-normalized, stored in DB
  createdAt: Date;
}

// ---------------------------------------------------------------------------
// Main export
// ---------------------------------------------------------------------------

export async function runGraphClustering(): Promise<void> {
  logger.info('Graph clustering: starting');
  await preloadModel();

  const since24h = new Date(Date.now() - ARTICLE_LOOKBACK_HOURS * 3_600_000);
  const since48h = new Date(Date.now() - STORY_LOOKBACK_HOURS * 3_600_000);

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

  // 2. Ensure embeddings (generate + persist if missing, batch for articles) -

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
      'Batch-generating missing article embeddings (title + lede)'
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

  // 3. Build undirected graph ----------------------------------------------

  const graph = new UndirectedGraph<
    { type: NodeType; dbId: string; title: string },
    { weight: number }
  >();

  for (const node of nodes) {
    graph.addNode(node.nodeKey, { type: node.type, dbId: node.dbId, title: node.title });
  }

  let edgeCount = 0;
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const score = cosineSimilarityTyped(nodes[i].embedding, nodes[j].embedding);
      const hoursDiff =
        Math.abs(nodes[i].createdAt.getTime() - nodes[j].createdAt.getTime()) /
        (60 * 60 * 1000);
      const timeWeight = Math.exp(-hoursDiff / 36);
      const finalScore = score * timeWeight;
      if (finalScore >= EDGE_WEIGHT_THRESHOLD) {
        graph.addEdge(nodes[i].nodeKey, nodes[j].nodeKey, { weight: finalScore });
        edgeCount++;
      }
    }
  }

  logger.info({ nodes: graph.order, edges: edgeCount }, 'Graph built');

  if (edgeCount === 0) {
    logger.info('No edges above threshold; no clusters to form');
    return;
  }

  // 4. Louvain community detection -----------------------------------------

  const communities = louvain(graph, { getEdgeWeight: 'weight', resolution: 1.0 });

  // Group nodes by community id
  const commMap = new Map<number, ClusterNode[]>();
  for (const node of nodes) {
    const commId = communities[node.nodeKey];
    if (commId === undefined) continue; // isolated – Louvain may omit
    if (!commMap.has(commId)) commMap.set(commId, []);
    commMap.get(commId)!.push(node);
  }

  // Handle nodes that Louvain didn't assign (isolated, no edges)
  const assignedKeys = new Set(Object.keys(communities));
  for (const node of nodes) {
    if (!assignedKeys.has(node.nodeKey)) {
      // give each isolated node its own unique community id (negative to avoid conflicts)
      const isolatedId = -(nodes.indexOf(node) + 1);
      commMap.set(isolatedId, [node]);
    }
  }

  logger.info({ communities: commMap.size }, 'Louvain communities resolved');

  // 5. Resolution logic ----------------------------------------------------

  let linked = 0;
  let created = 0;

  console.log('\n── Clustering Results (articles grouped per story) ──');

  for (const [commId, commNodes] of commMap.entries()) {
    const storyNodes = commNodes.filter((n) => n.type === 'story');
    const articleNodes = commNodes.filter((n) => n.type === 'article');

    if (articleNodes.length === 0) continue; // story-only community

    if (storyNodes.length > 0) {
      // Scenario A: Anchor story exists – pick the newest one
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

      // Visual transparency: show exactly which articles were linked to this story
      console.log('\n[LINKED TO STORY] Title: "' + anchor.title + '"');
      for (const a of articleNodes) {
        console.log(' - Article: "' + a.title + '"');
      }

      logger.info(
        { community: commId, storyId: anchor.dbId, articlesLinked: articleNodes.length },
        'Scenario A: linked articles to anchor story',
      );
    } else if (articleNodes.length >= 2) {
      // Scenario B: New event – create Story, average embeddings (already normalized), re-normalize average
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

      // Title: use the article with the most connections inside the graph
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
        const score =
          graph.hasEdge(article.nodeKey, seedArticle.nodeKey)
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

      // Visual transparency: show exactly which articles were grouped into this new story
      console.log('\n[NEW STORY] Title: "' + story.title + '"');
      for (const a of articleNodes) {
        console.log(' - Article: "' + a.title + '"');
      }

      logger.info(
        {
          community: commId,
          storyId: story.id,
          storyTitle: story.title,
          articlesLinked: articleNodes.length,
        },
        'Scenario B: created new story from community',
      );
    } else {
      // Scenario C: single orphan article – leave story_id as null
      logger.info(
        { community: commId, articleId: articleNodes[0].dbId, title: articleNodes[0].title },
        'Scenario C: orphan article, no cluster',
      );
    }
  }

  console.log('\n── Summary: ' + linked + ' articles linked, ' + created + ' new stories created ──');
  logger.info({ linked, storiesCreated: created }, 'Graph clustering complete');
}
