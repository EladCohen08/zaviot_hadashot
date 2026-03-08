import 'dotenv/config';
import * as fs from 'fs';
import * as path from 'path';
import { prisma } from '../../../../../packages/db/src';
import type { LookupState } from './extractor';

const DIR = __dirname;

/** LLM output: new clusters and matches to existing stories. */
export interface ResolvedPayload {
  new_clusters: Array<{ article_indices: number[]; title: string }>;
  matches: Array<{ article_index: number; story_index: number }>;
}

async function main(): Promise<void> {
  const lookupPath = path.join(DIR, 'lookup_state.json');
  const resolvedPath = path.join(DIR, 'resolved.json');

  if (!fs.existsSync(lookupPath)) {
    console.error('Missing lookup_state.json. Run extract first.');
    process.exitCode = 1;
    return;
  }
  if (!fs.existsSync(resolvedPath)) {
    console.error('Missing resolved.json (LLM output).');
    process.exitCode = 1;
    return;
  }

  const lookup_state: LookupState = JSON.parse(fs.readFileSync(lookupPath, 'utf-8'));
  const resolved: ResolvedPayload = JSON.parse(fs.readFileSync(resolvedPath, 'utf-8'));

  const { articleIdByIndex, storyIdByIndex } = lookup_state;
  const processedArticleIds = new Set<string>();

  for (const cluster of resolved.new_clusters ?? []) {
    const story = await prisma.story.create({
      data: { title: cluster.title },
    });
    for (const idx of cluster.article_indices ?? []) {
      const articleId = articleIdByIndex[idx];
      if (!articleId) continue;
      await prisma.article.update({
        where: { id: articleId },
        data: { story_id: story.id, is_gold: true },
      });
      processedArticleIds.add(articleId);
    }
  }

  for (const m of resolved.matches ?? []) {
    const articleId = articleIdByIndex[m.article_index];
    const storyId = storyIdByIndex[m.story_index];
    if (!articleId || !storyId) continue;
    await prisma.article.update({
      where: { id: articleId },
      data: { story_id: storyId, is_gold: true },
    });
    processedArticleIds.add(articleId);
  }

  console.log(`✅ Processed ${processedArticleIds.size} articles (new_clusters + matches), all set is_gold: true.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
