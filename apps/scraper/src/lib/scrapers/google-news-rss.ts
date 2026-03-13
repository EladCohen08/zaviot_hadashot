import Parser from 'rss-parser';
import pLimit from 'p-limit';
import { logger } from '../logger';
import type { ArticleOutput } from '../../types';
import { ALLOWED_HEBREW_SOURCES } from './url-rules';

const BASE_RSS = 'https://news.google.com/rss';
const DEFAULT_FEED_URL = `${BASE_RSS}?hl=iw&gl=IL&ceid=IL:iw`;
const SEARCH_RSS = `${BASE_RSS}/search`;
const REQUEST_TIMEOUT_MS = 15_000;
const UNFURL_TIMEOUT_MS = 5_000;
const UNFURL_CONCURRENCY = 8;
const RSS_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const BATCH_SIZE = 50;

/** Lowercase substrings: sources whose name contains any of these are skipped as SEO spam. */
const SPAM_BLACKLIST = [
  'vietnam.vn',
  'mix-vale',
  'sortir',
  'konrad',
  'kyiv1',
  'euromix',
  'portugal news',
  'iustitiabg',
  'indeksonline',
  'aeroflap',
  'britishtheatre',
  'globenewswire',
  'yogonet',
  'world council',
  'pressreader',
];

export interface GoogleNewsRssInput {
  sites?: string[];
  queries?: string[];
}

export interface DateRange {
  after: string;
  before: string;
}

export interface FetchGoogleNewsRssOptions {
  fetchFullArticle?: boolean;
  concurrency?: number;
  dateRange?: DateRange;
}

interface GoogleNewsItem {
  link?: string;
  guid?: string | { value?: string };
  title?: string;
  pubDate?: string;
  contentSnippet?: string;
  content?: string;
  creator?: string;
  source?: string;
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

function buildSearchParams(q: string, dateRange?: DateRange): string {
  let query = q.trim();
  if (dateRange?.after && dateRange?.before) {
    query = `${query} after:${dateRange.after} before:${dateRange.before}`;
  }
  
  const params = new URLSearchParams();
  params.append('q', query);
  params.append('hl', 'iw');
  params.append('gl', 'IL');
  params.append('ceid', 'IL:iw');
  
  return params.toString();
}

export function buildGoogleNewsRssUrls(
  input: GoogleNewsRssInput | undefined,
  dateRange?: DateRange
): string[] {
  const sites = input?.sites?.filter((s) => s?.trim()) ?? [];
  const queries = input?.queries?.filter((q) => q?.trim()) ?? [];
  
  if (sites.length === 0 && queries.length === 0) {
    return [DEFAULT_FEED_URL];
  }
  
  const urls: string[] = [];
  
  for (const domain of sites) {
    const q = `site:${domain.trim()}`;
    urls.push(`${SEARCH_RSS}?${buildSearchParams(q, dateRange)}`);
  }
  
  for (const query of queries) {
    urls.push(`${SEARCH_RSS}?${buildSearchParams(query.trim(), dateRange)}`);
  }
  
  return [...new Set(urls)];
}

function normalizeTitleForDedup(title: string): string {
  return title.toLowerCase().replace(/\s+/g, ' ').trim();
}

async function unfurlGoogleNewsLinks(
  items: GoogleNewsItem[]
): Promise<Map<string, string>> {
  const limit = pLimit(UNFURL_CONCURRENCY);
  const tasks: Array<Promise<{ original: string; final: string } | null>> = [];

  for (const item of items) {
    const link =
      item.link ??
      (typeof item.guid === 'string'
        ? item.guid
        : (item.guid as any)?.value ?? '');
    if (!link || !link.includes('news.google.com')) continue;

    tasks.push(
      limit(async () => {
        const controller = new AbortController();
        const timeoutId = setTimeout(
          () => controller.abort(),
          UNFURL_TIMEOUT_MS
        );
        try {
          const res = await fetch(link, {
            signal: controller.signal,
          });
          clearTimeout(timeoutId);
          const finalUrl = res.url || link;
          return { original: link, final: finalUrl };
        } catch (err) {
          clearTimeout(timeoutId);
          logger.warn(
            { err, link },
            'Failed to unfurl Google News link, keeping original'
          );
          return { original: link, final: link };
        }
      })
    );
  }

  const map = new Map<string, string>();
  if (tasks.length === 0) return map;

  const results = await Promise.all(tasks);
  for (const res of results) {
    if (!res) continue;
    // Only set if we actually got a different URL or it is the first time
    if (!map.has(res.original)) {
      map.set(res.original, res.final);
    }
  }
  return map;
}

export async function parseGoogleNewsRssXml(
  xml: string
): Promise<ArticleOutput[]> {
  const parser = new Parser<object, GoogleNewsItem>({});
  
  let feed;
  try {
    feed = await parser.parseString(xml);
  } catch (err) {
    logger.error({ err }, 'Failed to parse RSS XML string');
    return [];
  }

  const items: GoogleNewsItem[] = (feed.items ?? []) as GoogleNewsItem[];
  const unfurled = await unfurlGoogleNewsLinks(items);

  const uniqueItemsMap = new Map<string, ArticleOutput>();
  const seenTitles = new Set<string>();

  for (const item of items) {
    let link =
      item.link ??
      (typeof item.guid === 'string'
        ? item.guid
        : (item.guid as any)?.value ?? '');
    if (link && unfurled.has(link)) {
      link = unfurled.get(link) ?? link;
    }
    if (!link || uniqueItemsMap.has(link)) continue;

    const titleStr = item.title ?? '';
    const normTitle = normalizeTitleForDedup(titleStr);
    
    if (seenTitles.has(normTitle)) continue;
    seenTitles.add(normTitle);

    const { headline, source: sourceFromTitle } = parseTitle(titleStr);
    const rawSource = (item.creator as string) ?? (item.source as string) ?? sourceFromTitle;
    const rawSourceLower = (rawSource ?? '').toLowerCase();
    if (SPAM_BLACKLIST.some((sub) => rawSourceLower.includes(sub))) continue;

    const isKnownSource = Array.from(ALLOWED_HEBREW_SOURCES).some((allowed) => 
      rawSource && rawSource.includes(allowed)
    );

    const pubDate = item.pubDate ? new Date(item.pubDate).toISOString() : new Date().toISOString();

    // When source would be Google News, use real source from title if present (e.g. "Headline - Ynet" → Ynet)
    const effectiveSource = isKnownSource
      ? rawSource
      : (sourceFromTitle && sourceFromTitle !== 'Unknown' ? sourceFromTitle : (rawSource || 'Google News RSS'));

    uniqueItemsMap.set(link, {
      title: headline,
      link: link,
      pubDate: pubDate,
      lede: '',
      source: effectiveSource,
    });
  }

  return Array.from(uniqueItemsMap.values());
}

export async function fetchGoogleNewsRssOutput(
  input: GoogleNewsRssInput | undefined,
  options: FetchGoogleNewsRssOptions = {}
): Promise<ArticleOutput[][]> {
  const urls = buildGoogleNewsRssUrls(input, options.dateRange);

  const allArticles: ArticleOutput[] = [];

  for (const feedUrl of urls) {
    try {
      const res = await fetch(feedUrl, { headers: { 'User-Agent': RSS_USER_AGENT } });
      const xml = await res.text();
      const articles = await parseGoogleNewsRssXml(xml);
      allArticles.push(...articles);
    } catch (err) {
      logger.warn({ err, feedUrl }, 'Failed to fetch/parse Google News feed');
    }
  }

  const batches: ArticleOutput[][] = [];
  for (let i = 0; i < allArticles.length; i += BATCH_SIZE) {
    batches.push(allArticles.slice(i, i + BATCH_SIZE));
  }
  return batches;
}
export function flattenBatches(batches: ArticleOutput[][]): ArticleOutput[] {
  return batches.flat();
}
