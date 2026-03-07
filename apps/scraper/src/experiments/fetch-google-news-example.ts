/**
 * Standalone TypeScript example: Fetch Google News RSS and normalize to Article schema.
 * Run: npx ts-node apps/scraper/src/experiments/fetch-google-news-example.ts
 *
 * Uses: rss-parser + native fetch. No Prisma/DB - just demonstrates the fetch + normalize flow.
 */
import Parser from 'rss-parser';

const RSS_FEED_URL = 'https://news.google.com/rss?hl=iw&gl=IL&ceid=IL:iw';
const LOOKBACK_MS = 24 * 60 * 60 * 1000;

interface NormalizedArticle {
  id?: string;
  title: string;
  lede: string;
  source: string;
  url: string;
  publishedAt: Date | null;
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseTitle(title: string): { headline: string; source: string } {
  const lastDash = title.lastIndexOf(' - ');
  if (lastDash > 0) {
    return {
      headline: title.slice(0, lastDash).trim(),
      source: title.slice(lastDash + 3).trim(),
    };
  }
  return { headline: title.trim(), source: 'Unknown' };
}

async function fetchAndNormalize(): Promise<NormalizedArticle[]> {
  const parser = new Parser({
    timeout: 15_000,
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NewsAggregator/1.0)' },
  });

  const feed = await parser.parseURL(RSS_FEED_URL);
  const cutoff = new Date(Date.now() - LOOKBACK_MS);
  const seenUrls = new Set<string>();
  const articles: NormalizedArticle[] = [];

  for (const item of feed.items ?? []) {
    const link = item.link ?? (typeof item.guid === 'string' ? item.guid : (item.guid as unknown as { value?: string })?.value);
    if (!link || seenUrls.has(link)) continue;
    seenUrls.add(link);

    const pubDate = item.pubDate ? new Date(item.pubDate) : null;
    if (pubDate && pubDate < cutoff) continue;

    const title = item.title ?? '';
    const { headline, source } = parseTitle(title);
    const description = item.contentSnippet ?? item.content ?? '';
    const lede = stripHtml(description).slice(0, 500) || headline;

    articles.push({ title: headline, lede, source, url: link, publishedAt: pubDate });
  }

  return articles;
}

async function main() {
  console.log('Fetching Google News RSS...\n');
  try {
    const articles = await fetchAndNormalize();
    console.log(`Fetched ${articles.length} articles (last 24h, deduped)\n`);
    console.log('Sample (first 3):');
    for (const a of articles.slice(0, 3)) {
      console.log(JSON.stringify({ title: a.title, source: a.source, url: a.url.slice(0, 60) + '...' }, null, 2));
    }
  } catch (err) {
    console.error('Error:', err);
    process.exitCode = 1;
  }
}

main();
