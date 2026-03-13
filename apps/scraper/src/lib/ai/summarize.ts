/**
 * Hebrew news summarization via AI server (server uses Ollama internally).
 * Runs after cluster step; picks up stories with no summary, generates 2–3 sentence summary per story.
 */
import 'dotenv/config';
import { prisma } from '../../../../../packages/db/src';
import { logger } from '../logger';
import {
  AI_SERVER_URL,
  SUMMARY_MAX_BODY_CHARS,
  SUMMARY_ENABLED,
  SUMMARY_REQUEST_TIMEOUT_MS,
} from './summarize-config';

const PROMPT_PREFIX = `אתה עוזר לסיכום חדשות. תפקידך לסכם בצורה עובדתית ותמציתית.

להלן מספר כתבות העוסקות באותו אירוע חדשותי:

`;

const PROMPT_SUFFIX = `

כתוב סיכום קצר של 2-3 משפטים בעברית.
חוקים:
- עובדות בלבד, ללא דעות או פרשנות
- גוף שלישי בלבד
- אל תזכיר שמות של אתרי חדשות או מקורות
- אם יש מידע סותר בין הכתבות, העדף את המידע המפורט יותר
- אל תתחיל במילים "הכתבות מתארות" או "לפניך" — פשוט סכם את האירוע ישירות
`;

const TITLE_DISPLAY_LEN = 40;

type ArticleInput = { title: string; description: string | null };

function buildArticlesBlock(articles: ArticleInput[]): string {
  return articles
    .map((a: ArticleInput) => {
      const body = (a.description ?? '').trim().slice(0, SUMMARY_MAX_BODY_CHARS);
      return `כותרת: ${a.title}\nתוכן: ${body}`;
    })
    .join('\n\n');
}

function buildPrompt(articles: ArticleInput[]): string {
  return PROMPT_PREFIX + buildArticlesBlock(articles) + PROMPT_SUFFIX;
}

async function callSummarizeServer(prompt: string): Promise<string> {
  const base = AI_SERVER_URL.replace(/\/$/, '');
  const url = `${base}/summarize`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), SUMMARY_REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`AI server ${res.status}: ${text.slice(0, 200)}`);
    }
    const data = (await res.json()) as { summary?: string; detail?: string };
    if (data.detail) throw new Error(data.detail);
    return (data.summary ?? '').trim();
  } catch (e) {
    clearTimeout(timeoutId);
    if (e instanceof Error) throw e;
    throw new Error(String(e));
  }
}

/**
 * Run summarization for all stories that have no summary yet.
 * On AI server errors: log warning, skip that story (summary stays null for retry next iteration).
 * Returns number of stories summarized.
 */
export async function runSummarizeOnly(): Promise<number> {
  if (!SUMMARY_ENABLED) {
    console.log('[summarize] Disabled (SUMMARY_ENABLED=false)');
    return 0;
  }

  const start = Date.now();
  const stories = await prisma.story.findMany({
    where: { summary: null },
    select: {
      id: true,
      title: true,
      articles: {
        select: { title: true, description: true },
        orderBy: { published_at: 'desc' },
      },
    },
  });

  const toProcess = stories.filter(
    (s: { articles: ArticleInput[] }) => s.articles.length > 0
  );
  if (toProcess.length === 0) {
    console.log('[summarize] 0 stories to summarize');
    return 0;
  }

  console.log(`[summarize] ${toProcess.length} stories to summarize`);

  let summarized = 0;
  for (let i = 0; i < toProcess.length; i++) {
    const story = toProcess[i];
    const storyStart = Date.now();
    const titleDisplay =
      story.title.length > TITLE_DISPLAY_LEN
        ? story.title.slice(0, TITLE_DISPLAY_LEN) + '...'
        : story.title;

    try {
      const prompt = buildPrompt(
        story.articles.map((a: ArticleInput) => ({
          title: a.title,
          description: a.description,
        }))
      );
      const summary = await callSummarizeServer(prompt);
      if (!summary) {
        logger.warn(
          { storyId: story.id, title: story.title },
          '[summarize] Empty response from AI server, skipping'
        );
        continue;
      }
      await prisma.story.update({
        where: { id: story.id },
        data: { summary },
      });
      summarized += 1;
      const elapsed = (Date.now() - storyStart) / 1000;
      console.log(
        `[summarize] ${i + 1}/${toProcess.length} | "${titleDisplay}" | ${elapsed.toFixed(1)}s`
      );
    } catch (err) {
      logger.warn(
        { err, storyId: story.id, title: story.title },
        '[summarize] AI server error or unreachable, skipping story'
      );
      // story stays with summary: null — will be retried next iteration
    }
  }

  const totalSec = ((Date.now() - start) / 1000).toFixed(1);
  console.log(`[summarize] Done in ${totalSec}s | ${summarized} stories summarized`);
  return summarized;
}
