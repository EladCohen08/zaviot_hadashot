/**
 * Louvain clustering benchmark (read-only, no DB writes).
 * Usage: npm run test:clustering -- [--count N]
 */
import 'dotenv/config';
import { UndirectedGraph } from 'graphology';
import louvain from 'graphology-communities-louvain';
import { prisma } from '../../../../packages/db/src';
import { cosineSimilarityTyped } from '../lib/ai/matcher';
import { embedArticleBatch, preloadModel } from '../lib/ai/embeddings';
import { EDGE_WEIGHT_THRESHOLD } from '../lib/ai/graph-cluster';

const EXPERIMENT_VERSION = 'v2_maxlen256_batch256_fork';

function parseCount(): number {
  const idx = process.argv.indexOf('--count');
  if (idx >= 0 && process.argv[idx + 1]) {
    const n = parseInt(process.argv[idx + 1], 10);
    return isNaN(n) ? 50 : Math.max(1, n);
  }
  return 50;
}

interface ClusterNode {
  nodeKey: string;
  type: 'article' | 'story';
  dbId: string;
  title: string;
  embedding: Float32Array;
}

async function main() {
  const count = parseCount();

  console.log('\n── Clustering Benchmark ──');
  console.log('Experiment: clustering benchmark');
  console.log('Version:', EXPERIMENT_VERSION);
  console.log('Articles:', count);
  console.log('Threshold:', EDGE_WEIGHT_THRESHOLD);
  console.log('');

  const since24h = new Date(Date.now() - 24 * 3_600_000);
  const since48h = new Date(Date.now() - 48 * 3_600_000);

  const rawArticles = await prisma.article.findMany({
    where: { created_at: { gte: since24h } },
    take: count,
    orderBy: { created_at: 'desc' },
    select: { id: true, title: true, content_plain: true, embedding: true },
  });

  const rawStories = await prisma.story.findMany({
    where: { createdAt: { gte: since48h } },
    select: { id: true, title: true, embedding: true },
  });

  if (rawArticles.length === 0) {
    console.log('No articles in database. Run the scraper first.');
    await prisma.$disconnect();
    process.exitCode = 1;
    return;
  }

  await preloadModel();

  const nodes: ClusterNode[] = [];
  const articlesNeedingEmbedding = rawArticles.filter(
    (a) => !a.embedding || !Array.isArray(a.embedding)
  );
  const newEmbeddingsById = new Map<string, number[]>();

  if (articlesNeedingEmbedding.length > 0) {
    const batchInputs = articlesNeedingEmbedding.map((a) => ({
      title: a.title,
      content: a.content_plain ?? '',
    }));
    const batchEmbs = await embedArticleBatch(batchInputs);
    for (let i = 0; i < articlesNeedingEmbedding.length; i++) {
      newEmbeddingsById.set(articlesNeedingEmbedding[i].id, batchEmbs[i]);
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
    });
  }

  const storiesNeedingEmbedding = rawStories.filter(
    (s) => !s.embedding || !Array.isArray(s.embedding)
  );
  const newStoryEmbeddingsById = new Map<string, number[]>();

  if (storiesNeedingEmbedding.length > 0) {
    const batchInputs = storiesNeedingEmbedding.map((s) => ({
      title: s.title,
      content: '',
    }));
    const batchEmbs = await embedArticleBatch(batchInputs);
    for (let i = 0; i < storiesNeedingEmbedding.length; i++) {
      newStoryEmbeddingsById.set(storiesNeedingEmbedding[i].id, batchEmbs[i]);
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
    });
  }

  const graph = new UndirectedGraph<
    { type: string; dbId: string; title: string },
    { weight: number }
  >();

  for (const node of nodes) {
    graph.addNode(node.nodeKey, {
      type: node.type,
      dbId: node.dbId,
      title: node.title,
    });
  }

  let edgeCount = 0;
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const score = cosineSimilarityTyped(nodes[i].embedding, nodes[j].embedding);
      if (score >= EDGE_WEIGHT_THRESHOLD) {
        graph.addEdge(nodes[i].nodeKey, nodes[j].nodeKey, { weight: score });
        edgeCount++;
      }
    }
  }

  const communities = louvain(graph, { getEdgeWeight: 'weight', resolution: 1.0 });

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
      commMap.set(-(nodes.indexOf(node) + 1), [node]);
    }
  }

  const articleCommunities = Array.from(commMap.entries()).filter(([, members]) =>
    members.some((m) => m.type === 'article')
  );
  const orphans = articleCommunities.filter(([, m]) => m.length === 1).length;

  const multiArticleClusters = articleCommunities.filter(([, m]) => m.length >= 2);
  const clusterSizes = multiArticleClusters.map(([, m]) => m.length);
  const avgClusterSize =
    clusterSizes.length > 0
      ? clusterSizes.reduce((a, b) => a + b, 0) / clusterSizes.length
      : 0;

  console.log('Summary:');
  console.log('  nodes:', graph.order);
  console.log('  edges:', edgeCount);
  console.log('  communities:', commMap.size);
  console.log('  avg cluster size:', avgClusterSize.toFixed(2));
  console.log('  orphans:', orphans);
  console.log('');

  let clusterNum = 1;
  for (const [, members] of multiArticleClusters) {
    const articles = members.filter((m) => m.type === 'article');
    if (articles.length === 0) continue;
    console.log(`Cluster ${clusterNum} (${articles.length} articles)`);
    for (const a of articles) {
      console.log('  *', a.title);
    }
    console.log('');
    clusterNum++;
  }

  console.log('Orphans:', orphans);

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
