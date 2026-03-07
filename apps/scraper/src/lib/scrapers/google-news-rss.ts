/**
 * Google News RSS fetcher.
 * Maps RSS items directly to Article shape (raw link, title, snippet, source). No URL resolution or full-article fetch.
 */
import Parser from 'rss-parser';
import { logger } from '../logger';
import type { ArticleOutput } from '../../types';

const BASE_RSS = 'https://news.google.com/rss';
const DEFAULT_FEED_URL = `${BASE_RSS}?hl=iw&gl=IL&ceid=IL:iw`;
const SEARCH_RSS = `${BASE_RSS}/search`;
const LOOKBACK_MS = 2 * 24 * 60 * 60 * 1000; // 2 days for wider article yield
const REQUEST_TIMEOUT_MS = 15_000;
const RSS_USER_AGENT = 'Mozilla/5.0 (compatible; NewsAggregator/1.0)';
const BATCH_SIZE = 50;

/** Input: list of domains (e.g. ynet.co.il) and/or search queries. */
export interface GoogleNewsRssInput {
  sites?: string[];
  queries?: string[];
}

/** Date range for historical queries (YYYY-MM-DD). Appended to search query as after:... before:... */
export interface DateRange {
  after: string;
  before: string;
}

export interface FetchGoogleNewsRssOptions {
  /** Ignored; no full-article fetch. Kept for API compatibility. */
  fetchFullArticle?: boolean;
  /** Ignored; no network requests per item. Kept for API compatibility. */
  concurrency?: number;
  /** When set, appends "after:YYYY-MM-DD before:YYYY-MM-DD" to each search query for historical fetch. */
  dateRange?: DateRange;
}

/** Legacy shape for DB pipeline (url, publishedAt). */
export interface NormalizedArticle {
  id?: string;
  title: string;
  lede: string;
  source: string;
  url: string;
  publishedAt: Date | null;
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

/** Extract headline and source from Google title format: "Headline - Source". */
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
  const params = new URLSearchParams({
    q: query,
    hl: 'iw',
    gl: 'IL',
    ceid: 'IL:iw',
  });
  return params.toString();
}

/** Build RSS feed URLs for the given sites and queries. If both empty, returns default top-stories URL. */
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

/** Normalize title for duplicate detection (lowercase, collapse spaces). */
function normalizeTitleForDedup(title: string): string {
  return title.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Fetch RSS feeds and map items directly to ArticleOutput (no URL resolution, no full-article fetch).
 * Title-only: lede/content_plain is always "" for all items to avoid RSS boilerplate and enforce Gold Set rules.
 */
export async function fetchGoogleNewsRssOutput(
  input: GoogleNewsRssInput | undefined,
  options: FetchGoogleNewsRssOptions = {}
): Promise<ArticleOutput[][]> {
  const urls = buildGoogleNewsRssUrls(input, options.dateRange);
  const parser = new Parser<object, GoogleNewsItem>({
    timeout: REQUEST_TIMEOUT_MS,
    headers: { 'User-Agent': RSS_USER_AGENT },
  });

  const cutoff = new Date(Date.now() - LOOKBACK_MS);
  const rangeAfter = options.dateRange?.after ? new Date(options.dateRange.after) : null;
  const rangeBefore = options.dateRange?.before ? new Date(options.dateRange.before) : null;
  const rawItems: Array<{
    link: string;
    title: string;
    source: string;
    pubDate: Date | null;
    lede: string;
  }> = [];

  for (const feedUrl of urls) {
    try {
      const feed = await parser.parseURL(feedUrl);
      for (const item of feed.items ?? []) {
        const link =
          item.link ??
          (typeof item.guid === 'string' ? item.guid : (item.guid as unknown as { value?: string })?.value ?? '');
        if (!link) continue;
        const pubDate = item.pubDate ? new Date(item.pubDate) : null;
        if (options.dateRange && rangeAfter && rangeBefore) {
          if (!pubDate || pubDate < rangeAfter || pubDate > rangeBefore) continue;
        } else if (pubDate && pubDate < cutoff) {
          continue;
        }

        const titleStr = item.title ?? '';
        const { headline, source: sourceFromTitle } = parseTitle(titleStr);
        const source =
          (typeof item.creator === 'string' ? item.creator : null) ??
          (typeof item.source === 'string' ? item.source : null) ??
          sourceFromTitle;

        rawItems.push({
          link,
          title: headline,
          source,
          pubDate,
          lede: '',
        });
      }
    } catch (err) {
      logger.warn({ err, feedUrl }, 'Failed to parse Google News feed');
    }
  }

  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();
  const deduped: typeof rawItems = [];
  for (const r of rawItems) {
    if (seenUrls.has(r.link)) continue;
    seenUrls.add(r.link);
    const normTitle = normalizeTitleForDedup(r.title);
    if (seenTitles.has(normTitle)) continue;
    seenTitles.add(normTitle);
    deduped.push(r);
  }

  const articles: ArticleOutput[] = deduped.map((r) => ({
    title: r.title,
    link: r.link,
    pubDate: r.pubDate ? r.pubDate.toISOString() : '',
    lede: '', // Title-Only: content_plain must stay "" for Gold Set / anti-cheating
    source: r.source,
  }));

  const batches: ArticleOutput[][] = [];
  for (let i = 0; i < articles.length; i += BATCH_SIZE) {
    batches.push(articles.slice(i, i + BATCH_SIZE));
  }
  return batches;
}

/** Flatten batches into a single array. */
export function flattenBatches(batches: ArticleOutput[][]): ArticleOutput[] {
  return batches.flat();
}

export interface ParseRssOptions {
  dateRange?: DateRange;
}

/** Parse RSS XML string (e.g. from custom fetch with timeout/UA) into ArticleOutput[]. */
export async function parseGoogleNewsRssXml(
  xml: string,
  options: ParseRssOptions = {}
): Promise<ArticleOutput[]> {
  const parser = new Parser<object, GoogleNewsItem>({});
  const feed = await parser.parseString(xml);
  const rangeAfter = options.dateRange?.after ? new Date(options.dateRange.after) : null;
  const rangeBefore = options.dateRange?.before ? new Date(options.dateRange.before) : null;
  const rawItems: Array<{ link: string; title: string; source: string; pubDate: Date | null; lede: string }> = [];
  for (const item of feed.items ?? []) {
    const link =
      item.link ??
      (typeof item.guid === 'string' ? item.guid : (item.guid as unknown as { value?: string })?.value ?? '');
    if (!link) continue;
    const pubDate = item.pubDate ? new Date(item.pubDate) : null;
    if (rangeAfter && rangeBefore && (!pubDate || pubDate < rangeAfter || pubDate > rangeBefore)) continue;
    const titleStr = item.title ?? '';
    const { headline, source: sourceFromTitle } = parseTitle(titleStr);
    const source =
      (typeof item.creator === 'string' ? item.creator : null) ??
      (typeof item.source === 'string' ? item.source : null) ??
      sourceFromTitle;
    rawItems.push({ link, title: headline, source, pubDate, lede: '' });
  }
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();
  const deduped: typeof rawItems = [];
  for (const r of rawItems) {
    if (seenUrls.has(r.link)) continue;
    seenUrls.add(r.link);
    const normTitle = normalizeTitleForDedup(r.title);
    if (seenTitles.has(normTitle)) continue;
    seenTitles.add(normTitle);
    deduped.push(r);
  }
  return deduped.map((r) => ({
    title: r.title,
    link: r.link,
    pubDate: r.pubDate ? r.pubDate.toISOString() : '',
    lede: '',
    source: r.source,
  }));
}

/**
 * Legacy: fetch default feed only, return NormalizedArticle[] for DB.
 */
export async function fetchGoogleNewsRss(): Promise<NormalizedArticle[]> {
  const batches = await fetchGoogleNewsRssOutput(undefined, {});
  const articles = flattenBatches(batches);
  return articles.map((a) => ({
    title: a.title,
    lede: a.lede,
    source: a.source,
    url: a.link,
    publishedAt: a.pubDate ? new Date(a.pubDate) : null,
  }));
}
