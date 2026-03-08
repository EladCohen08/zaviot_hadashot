import 'dotenv/config';
import * as fs from 'fs';
import * as path from 'path';
import { prisma } from '../../../../../packages/db/src';

const DIR = __dirname;

/** Index 0–79 → real article id. Index 0–19 → real story id (for active_stories). */
export interface LookupState {
  articleIdByIndex: string[];
  storyIdByIndex: string[];
}

/** Payload for LLM: no DB IDs, only indices and titles. */
export interface LLMPayload {
  active_stories: Array<{ n: number; t: string }>;
  batch: Array<{ n: number; t: string }>;
}

async function main(): Promise<void> {
  const [articles, stories] = await Promise.all([
    prisma.article.findMany({
      where: { is_gold: false },
      take: 80,
      orderBy: { published_at: 'desc' },
      select: { id: true, title: true },
    }),
    prisma.story.findMany({
      take: 20,
      orderBy: { createdAt: 'desc' },
      select: { id: true, title: true },
    }),
  ]);

  const articleIdByIndex = articles.map((a) => a.id);
  const storyIdByIndex = stories.map((s) => s.id);

  const lookup_state: LookupState = {
    articleIdByIndex,
    storyIdByIndex,
  };

  const llm_payload: LLMPayload = {
    active_stories: stories.map((s, i) => ({ n: i, t: s.title })),
    batch: articles.map((a, i) => ({ n: i, t: a.title })),
  };

  const lookupPath = path.join(DIR, 'lookup_state.json');
  const payloadPath = path.join(DIR, 'llm_payload.json');

  fs.writeFileSync(lookupPath, JSON.stringify(lookup_state, null, 2));
  fs.writeFileSync(payloadPath, JSON.stringify(llm_payload, null, 2));

  console.log(`✅ Wrote ${lookupPath}`);
  console.log(`✅ Wrote ${payloadPath} (${articles.length} articles, ${stories.length} stories)`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
