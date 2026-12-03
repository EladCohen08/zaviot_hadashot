import 'dotenv/config';
import * as fs from 'fs';
import * as path from 'path';
const dbPath = path.resolve(__dirname, '../../../../../packages/db/src');
const { prisma } = require(dbPath);

/** Normalize and parse JSON: strip BOM, fix Unicode spaces, Hebrew interior quotes, then parse. */
function parseResolvedJson(content: string): unknown {
  let raw = content
    .replace(/\uFEFF/g, '')                                    // BOM
    .replace(/\u00A0/g, ' ')                                   // no-break space → space
    .replace(/\u2000|\u2001|\u2002|\u2003|\u2004|\u2005|\u2006|\u2007|\u2008|\u2009|\u200A|\u202F|\u205F/g, ' ');  // other Unicode spaces → space
  raw = raw.replace(/(\p{Script=Hebrew})"(\p{Script=Hebrew})/gu, '$1״$2');  // ASCII " between Hebrew → gershayim
  return JSON.parse(raw);
}

async function main() {
  const dir = __dirname;
  const resolvedPath = path.join(dir, 'resolved.json');
  const lookupPath = path.join(dir, 'lookup_state.json');

  if (!fs.existsSync(resolvedPath)) {
    console.error('Missing resolved.json. Run the LLM step first.');
    process.exitCode = 1;
    return;
  }
  if (!fs.existsSync(lookupPath)) {
    console.error('Missing lookup_state.json. Run extract first.');
    process.exitCode = 1;
    return;
  }

  const resolved = parseResolvedJson(fs.readFileSync(resolvedPath, 'utf-8')) as {
    new_clusters?: Array<{ title: string; article_indices?: number[]; orphan_indices?: number[] }>;
    matches?: Array<{ article_index?: number; orphan_index?: number; story_index: number }>;
  };
  const lookup = parseResolvedJson(fs.readFileSync(lookupPath, 'utf-8')) as {
    articleIdByIndex: string[];
    storyIdByIndex: string[];
    orphanIdByIndex?: string[];
  };

  let newClustersCreated = 0;
  let articlesMatched = 0;
  let orphansResolved = 0;

  await prisma.$transaction(async (tx: any) => {

    // ── 1. NEW CLUSTERS ──────────────────────────────────────────────────────
    // Each new_cluster can contain article_indices (from batch) and/or
    // orphan_indices (from previous batches). Both get linked to the new story.
    for (const cluster of resolved.new_clusters ?? []) {
      const story = await tx.story.create({ data: { title: cluster.title } });
      newClustersCreated++;

      const articleIds: string[] = (cluster.article_indices ?? [])
        .map((idx: number) => lookup.articleIdByIndex[idx])
        .filter(Boolean);

      const orphanIds: string[] = (cluster.orphan_indices ?? [])
        .map((idx: number) => (lookup.orphanIdByIndex ?? [])[idx])
        .filter(Boolean);

      const allIds = [...articleIds, ...orphanIds];

      if (allIds.length > 0) {
        await tx.article.updateMany({
          where: { id: { in: allIds } },
          data: { story_id: story.id, is_gold: true }
        });
        articlesMatched += articleIds.length;
        orphansResolved += orphanIds.length;
      }

      console.log(`  ✅ NEW STORY: "${story.title}"`);
      console.log(`     articles: [${articleIds.length}]  orphans resolved: [${orphanIds.length}]`);
    }

    // ── 2. MATCHES ───────────────────────────────────────────────────────────
    // Group by story_index to minimize DB round-trips.
    // Supports both { article_index, story_index } and { orphan_index, story_index }.
    const matchGroups: Record<number, string[]> = {};

    for (const match of resolved.matches ?? []) {
      const storyIdx: number = match.story_index;
      if (!matchGroups[storyIdx]) matchGroups[storyIdx] = [];

      if (match.article_index !== undefined) {
        const id = lookup.articleIdByIndex[match.article_index];
        if (id) {
          matchGroups[storyIdx].push(id);
          articlesMatched++;
        }
      }

      if (match.orphan_index !== undefined) {
        const id = (lookup.orphanIdByIndex ?? [])[match.orphan_index];
        if (id) {
          matchGroups[storyIdx].push(id);
          orphansResolved++;
        }
      }
    }

    for (const [storyIdx, ids] of Object.entries(matchGroups)) {
      const storyId = lookup.storyIdByIndex[parseInt(storyIdx)];
      if (!storyId || ids.length === 0) continue;

      await tx.article.updateMany({
        where: { id: { in: ids } },
        data: { story_id: storyId, is_gold: true }
      });

      console.log(`  🔗 MATCHED ${ids.length} article(s) → story_index ${storyIdx}`);
    }

  }, { timeout: 30000 });

  console.log(`\n✅ Injection Complete`);
  console.log(`   New stories created : ${newClustersCreated}`);
  console.log(`   Batch articles linked: ${articlesMatched}`);
  console.log(`   Orphans resolved    : ${orphansResolved}`);
}

main().catch(err => console.error(err)).finally(() => prisma.$disconnect());
