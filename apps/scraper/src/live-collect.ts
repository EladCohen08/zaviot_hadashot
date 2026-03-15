/**
 * Live fetcher for the 10-minute watch loop.
 * Fetches only recent articles (last 6 hours) from a small set of feeds.
 * Opposite of fast-collect (bulk harvester): fast, light, frequent.
 */
import 'dotenv/config';
import pLimit from 'p-limit';
import Parser from 'rss-parser';
import { prisma, DiscoveryMethod } from '../../../packages/db/src';
import {
  buildGoogleNewsRssUrls,
  parseGoogleNewsRssXml,
  type DateRange,
} from './lib/scrapers/google-news-rss';
import type { ArticleOutput } from './types';


const RSS_TIMEOUT_MS = 8000;
const MIVZAKIM_RSS_TIMEOUT_MS = 18_000;
const CONCURRENCY = 10;
const BACKOFF_AFTER_429_MS = 30_000;

const rssParser = new Parser({ timeout: RSS_TIMEOUT_MS });

/** Fix unescaped & in XML that cause "Invalid character in entity name" (e.g. TheMarker, some Israeli feeds). */
function sanitizeXmlForParser(xml: string): string {
  return xml.replace(
    /&(?!(?:amp|lt|gt|apos|quot);|#\d+;|#x[0-9a-fA-F]+;)/gi,
    '&amp;'
  );
}

const topicSeeds: Record<string, string[]> = {
  'Military / Security': ['צה"ל', 'ביטחון', 'מלחמה', 'צבא', 'פיקוד', 'טרור', 'גבול', 'חטיבה', 'פעולה', 'מבצע'],
  'Politics': ['ממשלה', 'כנסת', 'חוק', 'פוליטיקה', 'שרים', 'בחירות', 'מפלגה', 'קואליציה', 'אופוזיציה', 'ח"כ'],
  'Economy': ['כלכלה', 'משק', 'בנק', 'כסף', 'עסקים', 'שוק', 'מחירים', 'השקעות', 'תעסוקה', 'מס'],
  'Technology': ['טכנולוגיה', 'הייטק', 'אפליקציה', 'מחשבים', 'סייבר', 'רשת', 'סטארטאפ', 'חדשנות', 'תוכנה'],
  'Sports': ['ספורט', 'כדורגל', 'כדורסל', 'אליפות', 'ליגה', 'משחק', 'קבוצה', 'שחקן', 'תחרות', 'ניצחון'],
  'Health': ['בריאות', 'רפואה', 'בית חולים', 'מחלה', 'טיפול', 'משרד הבריאות', 'תרופה', 'חיסון', 'רופא'],
  'Society / Culture': ['חברה', 'חינוך', 'תרבות', 'ישראל', 'אנשים', 'קהילה', 'משפחה', 'פנאי', 'אומנות', 'חג'],
  'International': ['עולם', 'ארה"ב', 'אירופה', 'בינלאומי', 'מדינה', 'חוץ', 'נשיא', 'דיפלומטיה', 'סנקציות'],
  'Crime / Law': ['משטרה', 'משפט', 'פלילי', 'חקירה', 'בית משפט', 'חוק', 'מאסר', 'עורך דין', 'תביעה'],
};

const TOPIC_URLS = [
  'https://news.google.com/rss/headlines/section/topic/NATION?hl=iw&gl=IL&ceid=IL:iw',
  'https://news.google.com/rss/headlines/section/topic/WORLD?hl=iw&gl=IL&ceid=IL:iw',
  'https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=iw&gl=IL&ceid=IL:iw',
  'https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=iw&gl=IL&ceid=IL:iw',
  'https://news.google.com/rss/headlines/section/topic/ENTERTAINMENT?hl=iw&gl=IL&ceid=IL:iw',
  'https://news.google.com/rss/headlines/section/topic/SPORTS?hl=iw&gl=IL&ceid=IL:iw',
  'https://news.google.com/rss/headlines/section/topic/SCIENCE?hl=iw&gl=IL&ceid=IL:iw',
  'https://news.google.com/rss/headlines/section/topic/HEALTH?hl=iw&gl=IL&ceid=IL:iw',
];

const MIVZAKIM_FEEDS = [
  { sourceName: 'Ynet', url: 'http://www.ynet.co.il/Integration/StoryRss1854.xml' },
  { sourceName: 'Walla', url: 'https://rss.walla.co.il/feed/22' },
  { sourceName: 'Maariv', url: 'https://www.maariv.co.il/Rss/RssMivzakim' },
  { sourceName: 'Israel Hayom', url: 'https://www.israelhayom.co.il/rss' },
  { sourceName: 'N12', url: 'https://storage.googleapis.com/mako-sitemaps/rssHomepage.xml' },
  // Fallbacks when primary feed fails (500 / timeout / empty)
  { sourceName: 'Ynet', url: 'http://www.ynet.co.il/Integration/StoryRss2.xml' },
];

const DIRECT_RSS_FEEDS = [
  { sourceName: 'Ynet', url: 'http://www.ynet.co.il/Integration/StoryRss2.xml' },
  { sourceName: 'Walla', url: 'https://rss.walla.co.il/feed/1?type=main' },
  { sourceName: 'N12', url: 'https://rcs.mako.co.il/rss/news-israel.xml' },
  { sourceName: 'Haaretz', url: 'https://www.haaretz.co.il/cmlink/1.1470869' },
  { sourceName: 'Maariv', url: 'https://www.maariv.co.il/Rss/RssChadashot' },
  { sourceName: 'Israel Hayom', url: 'https://www.israelhayom.co.il/rss' },
  { sourceName: 'Calcalist', url: 'https://www.calcalist.co.il/GeneralRSS/0,16335,L-3220,00.xml' },
  { sourceName: 'TheMarker', url: 'https://www.themarker.com/cmlink/1.146023' },
  { sourceName: 'Globes', url: 'https://www.globes.co.il/webservice/rss/rssfeeder.asmx/FeederNode?nodeID=821' },
  { sourceName: 'Arutz 7', url: 'https://www.inn.co.il/Rss.aspx' },
  { sourceName: 'Kikar HaShabbat', url: 'https://www.kikar.co.il/rss.php' },
  { sourceName: 'Makor Rishon', url: 'https://www.makorrishon.co.il/feed/' },
];

const TRASH_TITLE_PATTERNS = [
  /הורוסקופ/,
  /מזל (טלה|שור|תאומים|סרטן|אריה|בתולה|מאזניים|עקרב|קשת|גדי|דלי|דגים)/,
  /הגרלת הלוטו/,
  /טוטו.*תוצאות/,
  /מזג האוויר ל/,
  /Investing\.com/,
  /פרשת השבוע/,
];

const USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
];

class RateLimit429Error extends Error {
  constructor() {
    super('429 Too Many Requests');
    this.name = 'RateLimit429Error';
  }
}

/** Strip query params and trailing slash for stable dedup and DB lookups. */
export function normalizeUrl(rawUrl: string): string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return rawUrl || '';
  let u = rawUrl.trim();
  const q = u.indexOf('?');
  if (q !== -1) u = u.slice(0, q);
  return u.replace(/\/+$/, '') || u;
}

/** Normalize title for dedup and Google→Direct override: aggressive so "99% identical" titles match. */
function normalizeTitle(title: string): string {
  let s = (title ?? '').trim().toLowerCase();
  s = s.replace(/[\u200B-\u200D\uFEFF]/g, ''); // zero-width and BOM
  const prefixRe =
    /^(צפו:\s*|תיעוד:\s*|פרסום ראשון:\s*|הותר לפרסום:\s*|דיווח:\s*|בלעדי:\s*)+/i;
  s = s.replace(prefixRe, '');
  s = s.replace(/["'"''„‟‚‛\-–—־,;:!?().\[\]{}<>\/\\|]/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

function formatDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Single date window: last 6 hours. */
function getLiveDateWindow(): DateRange {
  const now = new Date();
  const sixHoursAgo = new Date(Date.now() - 6 * 3_600_000);
  return {
    after: formatDate(sixHoursAgo),
    before: formatDate(now),
  };
}

type FetchTask =
  | { type: 'search'; keyword: string; category: string; dateRange: DateRange }
  | { type: 'topic'; url: string }
  | { type: 'direct'; url: string; sourceName: string; category?: string };

function buildLivePermutation(): FetchTask[] {
  const dateWindow = getLiveDateWindow();
  const list: FetchTask[] = [];

  for (const url of TOPIC_URLS) {
    list.push({ type: 'topic', url });
  }

  for (const [category, keywords] of Object.entries(topicSeeds)) {
    for (const keyword of keywords) {
      list.push({ type: 'search', keyword, category, dateRange: dateWindow });
    }
  }

  for (const feed of DIRECT_RSS_FEEDS) {
    list.push({ type: 'direct', url: feed.url, sourceName: feed.sourceName });
  }

  for (const feed of MIVZAKIM_FEEDS) {
    list.push({
      type: 'direct',
      url: feed.url,
      sourceName: feed.sourceName,
      category: 'Mivzak',
    });
  }
  return list;
}

let uaIndex = 0;
function nextUserAgent(): string {
  const ua = USER_AGENTS[uaIndex % USER_AGENTS.length];
  uaIndex += 1;
  return ua;
}

async function fetchOneRss(url: string): Promise<ArticleOutput[]> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), RSS_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': nextUserAgent() },
    });
    clearTimeout(timeoutId);
    if (res.status === 429) throw new RateLimit429Error();
    if (!res.ok) return [];
    const xml = await res.text();
    const parsed = await parseGoogleNewsRssXml(xml);
    return parsed;
  } catch (err) {
    clearTimeout(timeoutId);
    if (err instanceof RateLimit429Error) throw err;
    return [];
  }
}

type FetchDirectRssOptions = { timeoutMs?: number; referer?: string; isMivzakim?: boolean };

async function fetchDirectRss(
  url: string,
  options: FetchDirectRssOptions = {}
): Promise<Parser.Output<unknown>> {
  const timeoutMs = options.timeoutMs ?? RSS_TIMEOUT_MS;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = {
      'User-Agent': nextUserAgent(),
      Accept: 'application/xml, text/xml, */*',
    };
    if (options.referer) headers['Referer'] = options.referer;
    const res = await fetch(url, { signal: controller.signal, headers });
    clearTimeout(timeoutId);
    if (res.status === 429) throw new RateLimit429Error();
    if (!res.ok) {
      return { items: [] } as Parser.Output<unknown>;
    }
    let xml = await res.text();
    // Force UTF-8 so parser doesn't choke on Ynet/Maariv (windows-1255)
    xml = xml.replace(/encoding=["'](windows-1255|iso-8859-8)["']/gi, 'encoding="utf-8"');
    xml = sanitizeXmlForParser(xml);

    const parsed = await rssParser.parseString(xml);
    return parsed as Parser.Output<unknown>;
  } catch (err) {
    clearTimeout(timeoutId);
    if (err instanceof RateLimit429Error) throw err;
    if (!options.isMivzakim) {
      console.error(`[fetchDirectRss] Failed ${url}:`, (err as Error).message);
    }
    throw err;
  }
}

const ENRICH_TIMEOUT_MS = 5000;

async function enrichImageUrl(url: string): Promise<string | null> {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.hostname === 'news.google.com') return null;
  } catch {
    return null;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), ENRICH_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': nextUserAgent() },
    });
    clearTimeout(timeoutId);
    if (!res.ok) return null;

    const html = await res.text();
    const metaTags = html.match(/<meta[^>]+>/gi) ?? [];

    let imageUrl: string | null = null;

    for (const tag of metaTags) {
      const hasOgImage = /property=["']og:image["']/i.test(tag);
      const hasTwitterImage = /name=["']twitter:image["']/i.test(tag);
      if (!hasOgImage && !hasTwitterImage) continue;

      const contentMatch = tag.match(/content=["']([^"']+)["']/i);
      if (contentMatch && contentMatch[1]) {
        imageUrl = contentMatch[1];
        break;
      }
    }

    return imageUrl || null;
  } catch {
    clearTimeout(timeoutId);
    return null;
  }
}

function isTrashTitle(title: string): boolean {
  return TRASH_TITLE_PATTERNS.some((re) => re.test(title));
}

function normalizeSourceName(raw?: string): string {
  return (raw || 'Unknown').trim() || 'Unknown';
}

function sourceNameToId(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9\u0590-\u05ff\-]/g, '');
  return slug ? `source-${slug}` : 'source-unknown';
}

async function ensureGoogleNewsSource() {
  // Deprecated: Google News is now treated purely as a discovery feed.
  // This function is kept as a no-op placeholder to avoid breaking imports.
  return {
    id: 'google-news',
    name: 'Google News',
    homepage_url: 'https://news.google.com',
    discovery_method: DiscoveryMethod.GOOGLE_NEWS_RSS,
    discovery_url: 'https://news.google.com/rss?hl=iw&gl=IL&ceid=IL:iw',
    article_url_pattern: '^https?://news\\.google\\.com/rss/articles/.+',
  };
}

export async function runLiveCollect(): Promise<number> {
  const startTime = Date.now();
  const sourceNameToDbId = new Map<string, string>();

  // Load existing title+source from last 24h for lightweight deduplication.
  // Key by normalized title only; when duplicates exist, prefer non-Google News.
  const since24h = new Date(Date.now() - 24 * 3_600_000);
  const existing = await prisma.article.findMany({
    where: { published_at: { gte: since24h } },
    select: { id: true, title: true, source_id: true, url: true, source: { select: { name: true } } },
  });
  const existingTitleSource = new Map<string, { id: string; url: string; sourceName: string }>();
  for (const a of existing) {
    const key = normalizeTitle(a.title ?? '');
    const sourceName = (a.source as { name?: string } | null)?.name ?? 'Unknown';
    const existingEntry = existingTitleSource.get(key);
    const preferThis = !existingEntry || (sourceName !== 'Google News' && existingEntry.sourceName === 'Google News');
    if (preferThis) {
      existingTitleSource.set(key, { id: a.id, url: a.url, sourceName });
    }
  }

  const permutation = buildLivePermutation();
  const total = permutation.length;
  console.log(`[live-collect] Starting — ${total} requests queued`);

  const limit = pLimit(CONCURRENCY);
  const seenLinks = new Set<string>(); // normalized URLs
  const seenTitleSource = new Map<string, { sourceName: string; articleId: string | null }>();
  let totalFetched = 0;
  let totalInserted = 0;
  let totalTrashFiltered = 0;
  let skippedDbDuplicates = 0;
  let useHalfSpeed = false;
  const limitHalf = pLimit(5);

  const runBatch = async (batch: FetchTask[]) => {
    const limiter = useHalfSpeed ? limitHalf : limit;
    const tasks = batch.map((item) =>
      limiter(async (): Promise<Array<ArticleOutput & { description?: string; category?: string }>> => {
        try {
          if (item.type === 'direct') {
            const isMivzakim = item.category === 'Mivzak';
            const opts: FetchDirectRssOptions = isMivzakim
              ? { timeoutMs: MIVZAKIM_RSS_TIMEOUT_MS, isMivzakim: true }
              : {};
            if (isMivzakim && item.url.includes('ynet')) {
              opts.referer = 'https://www.ynet.co.il/';
            }
            let feed: Parser.Output<unknown>;
            try {
              feed = await fetchDirectRss(item.url, opts);
            } catch (err) {
              if (isMivzakim) {
                console.warn(
                  `[Mivzakim] ${item.sourceName}: FAILED — ${(err as Error).message}`
                );
              }
              feed = { items: [] } as Parser.Output<unknown>;
            }
            if (isMivzakim) {
              const n = (feed.items ?? []).length;
              console.log(`[Mivzakim] ${item.sourceName}: ${n} items`);
            }
            const items = feed.items ?? [];
            return items.map((entry) => {
              const enclosure = (entry as any).enclosure as { url?: string } | undefined;
              const rawDesc =
                (entry.contentSnippet ?? (typeof entry.content === 'string' ? entry.content : '')).trim();
              const description = rawDesc ? rawDesc.slice(0, 2000) : undefined;
              const rawImageUrl = enclosure?.url;
              const imageUrl =
                rawImageUrl && !/wallabust\.png|mivzakim_share\.png/i.test(rawImageUrl)
                  ? rawImageUrl
                  : undefined;

              // Israeli feeds often tag local time as Z/GMT; strip fake UTC and force +02:00 (Israel)
              let pubDate: Date | null = null;
              const raw = entry.isoDate ?? entry.pubDate;
              if (raw) {
                const stripped = raw.replace(/\s*(GMT|UTC|Z|\+00:?00)\s*/gi, '').trim();
                pubDate = new Date(`${stripped} +02:00`);
              }
              const finalDate = (pubDate && !Number.isNaN(pubDate.getTime())) ? pubDate : new Date();
              return {
                title: entry.title ?? '',
                link: entry.link ?? '',
                pubDate: finalDate.toISOString(),
                // also expose the Date object for downstream safety
                publishedAt: finalDate,
                lede: description ?? '',
                source: item.sourceName,
                description,
                category: item.category ?? 'General',
                imageUrl,
              };
            });
          }
          let url = '';
          if (item.type === 'topic') {
            url = item.url;
          } else {
            const urls = buildGoogleNewsRssUrls({ queries: [item.keyword] }, item.dateRange);
            url = urls[0];
          }
          if (!url) return [];
          const articles = await fetchOneRss(url);
          return articles.map((a) => ({
            ...a,
            category: item.type === 'search' ? item.category : 'General',
          }));
        } catch (err) {
          if (err instanceof RateLimit429Error) {
            console.warn(`[live-collect] 429 — backing off ${BACKOFF_AFTER_429_MS / 1000}s`);
            useHalfSpeed = true;
            await new Promise((r) => setTimeout(r, BACKOFF_AFTER_429_MS));
          }
          return [];
        }
      })
    );
    return Promise.all(tasks);
  };

  const batchSize = 20;
  for (let i = 0; i < permutation.length; i += batchSize) {
    const batch = permutation.slice(i, i + batchSize);
    const results = await runBatch(batch);
    const flat = results.flat();
    totalFetched += flat.length;
    const done = Math.min(i + batchSize, permutation.length);
    process.stdout.write(`\r[fetch] ${done}/${total} sources | ${totalInserted} new articles`);

    const uniqueSourceNames = [...new Set(flat.map((a) => normalizeSourceName(a.source)))];
    const newSourceNames = uniqueSourceNames.filter((name) => !sourceNameToDbId.has(name));

    if (newSourceNames.length > 0) {
      const sourceHomepages = new Map<string, string>();
      for (const a of flat) {
        const name = normalizeSourceName(a.source);
        if (sourceHomepages.has(name)) continue;
        try {
          const u = new URL(a.link);
          sourceHomepages.set(name, u.origin);
        } catch {
          // ignore malformed URLs
        }
      }

      const newSources = newSourceNames.map((name) => {
        const id = sourceNameToId(name);
        const homepage: string | null = sourceHomepages.get(name) ?? null;
        return {
          id,
          name,
          homepage_url: homepage,
          discovery_method: DiscoveryMethod.GOOGLE_NEWS_RSS,
          discovery_url: '',
          article_url_pattern: '.*',
        };
      });
      await prisma.source.createMany({ data: newSources, skipDuplicates: true });
      const insertedSources = await prisma.source.findMany({
        where: { name: { in: newSourceNames } },
        select: { id: true, name: true },
      });
      for (const s of insertedSources) {
        sourceNameToDbId.set(s.name, s.id);
      }
    }

    // In-memory dedup by normalized title; prefer direct source over Google News (override ghost duplicates).
    const uniqueByTitle = new Map<string, (typeof flat)[number]>();
    for (const article of flat) {
      const normTitle = normalizeTitle(article.title);
      const sourceName = normalizeSourceName(article.source);
      const existing = uniqueByTitle.get(normTitle);
      const isDirect = sourceName !== 'Google News';
      if (!existing) {
        uniqueByTitle.set(normTitle, article);
      } else {
        const existingSource = normalizeSourceName(existing.source);
        if (existingSource === 'Google News' && isDirect) {
          uniqueByTitle.set(normTitle, article);
        }
      }
    }
    const uniqueBatch = [...uniqueByTitle.values()];

    let trashFiltered = 0;
    const parsePubDate = (raw: string | undefined, fallback?: Date | null): Date | null => {
      if (fallback && !Number.isNaN(fallback.getTime())) return fallback;
      if (!raw) return null;
      const dateStr =
        raw.includes('+') || raw.includes('GMT')
          ? raw
          : `${raw} +02:00`;
      const parsed = new Date(dateStr);
      return Number.isNaN(parsed.getTime()) ? null : parsed;
    };
    const toUpsert: Array<{
      url: string;
      title: string;
      description: string | null;
      top_image_url: string | null;
      published_at: Date | null;
      source_id: string;
      category: string;
      normTitle: string;
      sourceName: string;
      replaceExistingId?: string;
    }> = [];

    for (const a of uniqueBatch) {
      const normUrl = normalizeUrl(a.link);
      if (seenLinks.has(normUrl)) continue;
      seenLinks.add(normUrl);
      if (isTrashTitle(a.title)) {
        trashFiltered += 1;
        continue;
      }
      const sourceName = normalizeSourceName(a.source);
      const sourceId = sourceNameToDbId.get(sourceName);
      if (!sourceId) continue;
      const normTitle = normalizeTitle(a.title);
      // Use actual publish time when available; fall back to fetch time so we never persist null.
      const publishedAt =
        parsePubDate(a.pubDate, (a as { publishedAt?: Date | null }).publishedAt ?? null) ?? new Date();
      const existingFromDb = existingTitleSource.get(normTitle);
      const existingFromRun = seenTitleSource.get(normTitle);

      if (existingFromDb) {
        if (existingFromDb.sourceName !== 'Google News') {
          skippedDbDuplicates += 1;
          continue;
        }
        if (sourceName !== 'Google News') {
          toUpsert.push({
            url: normUrl,
            title: a.title,
            description: (a as { description?: string }).description ?? null,
            top_image_url: (a as { imageUrl?: string }).imageUrl ?? null,
            published_at: publishedAt,
            source_id: sourceId,
            category: (a as { category?: string }).category ?? 'General',
            normTitle,
            sourceName,
            replaceExistingId: existingFromDb.id,
          });
          continue;
        }
      }
      if (existingFromRun) {
        if (existingFromRun.sourceName !== 'Google News') {
          skippedDbDuplicates += 1;
          continue;
        }
        if (sourceName !== 'Google News') {
          if (existingFromRun.articleId) {
            toUpsert.push({
              url: normUrl,
              title: a.title,
              description: (a as { description?: string }).description ?? null,
              top_image_url: (a as { imageUrl?: string }).imageUrl ?? null,
              published_at: publishedAt,
              source_id: sourceId,
              category: (a as { category?: string }).category ?? 'General',
              normTitle,
              sourceName,
              replaceExistingId: existingFromRun.articleId,
            });
          } else {
            const idx = toUpsert.findIndex((x) => x.normTitle === normTitle && !x.replaceExistingId);
            if (idx !== -1) toUpsert.splice(idx, 1);
            seenTitleSource.set(normTitle, { sourceName, articleId: null });
            toUpsert.push({
              url: normUrl,
              title: a.title,
              description: (a as { description?: string }).description ?? null,
              top_image_url: (a as { imageUrl?: string }).imageUrl ?? null,
              published_at: publishedAt,
              source_id: sourceId,
              category: (a as { category?: string }).category ?? 'General',
              normTitle,
              sourceName,
            });
          }
          continue;
        }
      }
      seenTitleSource.set(normTitle, { sourceName, articleId: null });
      toUpsert.push({
        url: normUrl,
        title: a.title,
        description: (a as { description?: string }).description ?? null,
        top_image_url: (a as { imageUrl?: string }).imageUrl ?? null,
        published_at: publishedAt,
        source_id: sourceId,
        category: (a as { category?: string }).category ?? 'General',
        normTitle,
        sourceName,
      });
    }

    totalTrashFiltered += trashFiltered;
    if (trashFiltered > 0) {
      console.log(`[live-collect] Filtered ${trashFiltered} trash articles`);
    }

    if (toUpsert.length > 0) {
      const needsEnrichment = toUpsert.filter((art) => !art.top_image_url);
      if (needsEnrichment.length > 0) {
        const maxWorkers = Math.min(10, needsEnrichment.length);
        let idx = 0;

        const worker = async () => {
          while (idx < needsEnrichment.length) {
            const current = idx;
            idx += 1;
            const art = needsEnrichment[current];
            if (!art) break;
            try {
              const enriched = await enrichImageUrl(art.url);
              if (enriched) {
                art.top_image_url = enriched;
              }
            } catch {
              // ignore enrichment failures
            }
          }
        };

        await Promise.all(
          Array.from({ length: maxWorkers }, () => worker())
        );
      }

      for (const art of toUpsert) {
        let result: { id: string; url: string };
        if (art.replaceExistingId) {
          result = await prisma.article.update({
            where: { id: art.replaceExistingId },
            data: {
              url: art.url,
              title: art.title,
              description: art.description,
              published_at: art.published_at,
              source_id: art.source_id,
              category: art.category,
              top_image_url: art.top_image_url,
            },
          });
        } else {
          result = await prisma.article.upsert({
            where: { url: art.url },
            update: {
              title: art.title,
              published_at: art.published_at,
              description: art.description,
              top_image_url: art.top_image_url,
            },
            create: {
              url: art.url,
              title: art.title,
              description: art.description,
              published_at: art.published_at,
              source_id: art.source_id,
              category: art.category,
              top_image_url: art.top_image_url,
            },
          });
        }
        seenTitleSource.set(art.normTitle, { sourceName: art.sourceName, articleId: result.id });
        existingTitleSource.set(art.normTitle, { id: result.id, url: result.url, sourceName: art.sourceName });
        totalInserted += 1;
      }
    }
  }

  process.stdout.write('\n');
  const uniqueNew = seenLinks.size;
  const duration = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`[live-collect] Fetched ${totalFetched} articles, ${uniqueNew} new, ${totalTrashFiltered} trash filtered`);
  console.log(`[live-collect] Done in ${duration}s | inserted: ${totalInserted}`);
  if (skippedDbDuplicates > 0) {
    console.log(`[live-collect] Skipped ${skippedDbDuplicates} title+source duplicates`);
  }

  // Log Mivzakim distribution by site (helps debug when only one site appears in flashes).
  const since24hMivzak = new Date(Date.now() - 24 * 3_600_000);
  const mivzakim = await prisma.article.findMany({
    where: { category: 'Mivzak', published_at: { gte: since24hMivzak } },
    select: { source_id: true, source: { select: { name: true } } },
  });
  const bySite = new Map<string, number>();
  for (const a of mivzakim) {
    const name = (a.source as { name?: string } | null)?.name ?? 'Unknown';
    bySite.set(name, (bySite.get(name) ?? 0) + 1);
  }
  if (bySite.size > 0) {
    const dist = [...bySite.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([site, count]) => `${site}: ${count}`)
      .join(', ');
    console.log(`[live-collect] Mivzakim distribution (last 24h): ${dist}`);
  } else {
    console.log(`[live-collect] Mivzakim distribution (last 24h): none`);
  }

  return totalInserted;
}

if (require.main === module) {
  runLiveCollect()
    .then((n) => {
      console.log(`[live-collect] Exiting. Inserted: ${n}`);
    })
    .catch((err) => {
      console.error('[live-collect] Fatal error:', err);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}

export default runLiveCollect;
