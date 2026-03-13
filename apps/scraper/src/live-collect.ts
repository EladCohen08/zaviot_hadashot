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
const CONCURRENCY = 10;
const BACKOFF_AFTER_429_MS = 30_000;

const rssParser = new Parser({ timeout: RSS_TIMEOUT_MS });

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
  | { type: 'direct'; url: string; sourceName: string };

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
  return prisma.source.upsert({
    where: { name: 'Google News' },
    update: {},
    create: {
      id: 'google-news',
      name: 'Google News',
      homepage_url: 'https://news.google.com',
      discovery_method: DiscoveryMethod.GOOGLE_NEWS_RSS,
      discovery_url: 'https://news.google.com/rss?hl=iw&gl=IL&ceid=IL:iw',
      article_url_pattern: '^https?://news\\.google\\.com/rss/articles/.+',
    },
  });
}

export async function runLiveCollect(): Promise<number> {
  const startTime = Date.now();
  const googleNewsSource = await ensureGoogleNewsSource();
  const sourceNameToDbId = new Map<string, string>();
  sourceNameToDbId.set('Google News', googleNewsSource.id);

  // Load existing title+source from last 24h for URL-agnostic dedup and Direct Override (track id, url, is_direct)
  const since24h = new Date(Date.now() - 24 * 3_600_000);
  const existing = await prisma.article.findMany({
    where: { published_at: { gte: since24h } },
    select: { id: true, title: true, source_id: true, url: true },
  });
  const existingTitleSource = new Map<
    string,
    { id: string; url: string; is_direct: boolean }
  >();
  for (const a of existing) {
    const key = `${a.source_id}::${normalizeTitle(a.title ?? '')}`;
    existingTitleSource.set(key, {
      id: a.id,
      url: a.url,
      is_direct: !a.url.includes('news.google.com'),
    });
  }
  const existingGoogleNewsCount = [...existingTitleSource.values()].filter((v) => v.url.includes('news.google.com')).length;
  // Lookup key is ONLY normalizeTitle(title)—no source_id. Incoming direct (e.g. Ynet) overrides any Google News row with same normalized title.
  const existingGoogleNewsByTitle = new Map<
    string,
    { id: string; url: string; title: string }
  >();
  for (const a of existing) {
    if (!a.url.includes('news.google.com')) continue;
    const norm = normalizeTitle(a.title ?? '');
    if (!norm) continue;
    existingGoogleNewsByTitle.set(norm, { id: a.id, url: a.url, title: a.title ?? '' });
  }

  const permutation = buildLivePermutation();
  const total = permutation.length;
  console.log(`[live-collect] Starting — ${total} requests queued`);

  const limit = pLimit(CONCURRENCY);
  const seenLinks = new Set<string>(); // normalized URLs
  const seenTitleSource = new Set<string>();
  let totalFetched = 0;
  let totalInserted = 0;
  let totalOverrides = 0;
  let totalTrashFiltered = 0;
  let skippedDbDuplicates = 0;
  let useHalfSpeed = false;
  let overrideDebug = { incomingDirect: 0, lookupFoundExisting: 0, overridePathTaken: 0 };
  const limitHalf = pLimit(5);

  const runBatch = async (batch: FetchTask[]) => {
    const limiter = useHalfSpeed ? limitHalf : limit;
    const tasks = batch.map((item) =>
      limiter(async (): Promise<Array<ArticleOutput & { description?: string; category?: string }>> => {
        try {
          if (item.type === 'direct') {
            const feed = await rssParser.parseURL(item.url);
            const items = feed.items ?? [];
            return items.map((entry) => {
              const pubDate = entry.isoDate ?? entry.pubDate ?? '';
              const enclosure = (entry as any).enclosure as { url?: string } | undefined;
              const rawDesc =
                (entry.contentSnippet ?? (typeof entry.content === 'string' ? entry.content : '')).trim();
              const description = rawDesc ? rawDesc.slice(0, 2000) : undefined;
              return {
                title: entry.title ?? '',
                link: entry.link ?? '',
                pubDate,
                lede: description ?? '',
                source: item.sourceName,
                description,
                category: 'General',
                imageUrl: enclosure?.url,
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
      const newSources = newSourceNames.map((name) => ({
        id: sourceNameToId(name),
        name,
        homepage_url: `https://unknown.local/${sourceNameToId(name)}`,
        discovery_method: DiscoveryMethod.GOOGLE_NEWS_RSS,
        discovery_url: '',
        article_url_pattern: '.*',
      }));
      await prisma.source.createMany({ data: newSources, skipDuplicates: true });
      const insertedSources = await prisma.source.findMany({
        where: { name: { in: newSourceNames } },
        select: { id: true, name: true },
      });
      for (const s of insertedSources) {
        sourceNameToDbId.set(s.name, s.id);
      }
    }

    // In-memory dedup: same normalized title + same source = keep only one (RSS often serves same article with different URLs)
    const uniqueBatch: typeof flat = [];
    const seenKeys = new Set<string>();
    for (const article of flat) {
      const sourceName = normalizeSourceName(article.source);
      const dedupKey = `${normalizeTitle(article.title)}|||${sourceName}`;
      if (!seenKeys.has(dedupKey)) {
        seenKeys.add(dedupKey);
        uniqueBatch.push(article);
      }
    }

    let trashFiltered = 0;
    const toUpsert: Array<{
      url: string;
      title: string;
      description: string | null;
      top_image_url: string | null;
      published_at: Date | null;
      source_id: string;
      category: string;
    }> = [];
    const toOverride: Array<{
      existingId: string;
      source_id: string;
      url: string;
      title: string;
      description: string | null;
      top_image_url: string | null;
      published_at: Date | null;
    }> = [];

    for (const a of uniqueBatch) {
      const normUrl = normalizeUrl(a.link);
      if (seenLinks.has(normUrl)) continue;
      seenLinks.add(normUrl);
      if (isTrashTitle(a.title)) {
        trashFiltered += 1;
        continue;
      }
      const normalizedName = normalizeSourceName(a.source);
      const sourceId = sourceNameToDbId.get(normalizedName) ?? googleNewsSource.id;
      const titleSourceKey = `${sourceId}::${normalizeTitle(a.title)}`;
      if (seenTitleSource.has(titleSourceKey)) continue;
      const incomingIsDirect = !a.link.includes('news.google.com');
      if (incomingIsDirect) overrideDebug.incomingDirect += 1;
      const existing = existingTitleSource.get(titleSourceKey);
      if (existing) {
        overrideDebug.lookupFoundExisting += 1;
        const existingIsGoogle = existing.url.includes('news.google.com');
        if (incomingIsDirect && existingIsGoogle) {
          overrideDebug.overridePathTaken += 1;
          toOverride.push({
            existingId: existing.id,
            source_id: sourceId,
            url: normUrl,
            title: a.title,
            description: (a as { description?: string }).description ?? null,
            top_image_url: (a as { imageUrl?: string }).imageUrl ?? null,
            published_at: a.pubDate ? new Date(a.pubDate) : null,
          });
          seenTitleSource.add(titleSourceKey);
        } else {
          skippedDbDuplicates += 1;
        }
        continue;
      }
      if (incomingIsDirect) {
        const lookupKey = normalizeTitle(a.title);
        const googleByTitle = existingGoogleNewsByTitle.get(lookupKey);
        if (googleByTitle) {
          overrideDebug.overridePathTaken += 1;
          toOverride.push({
            existingId: googleByTitle.id,
            source_id: sourceId,
            url: normUrl,
            title: a.title,
            description: (a as { description?: string }).description ?? null,
            top_image_url: (a as { imageUrl?: string }).imageUrl ?? null,
            published_at: a.pubDate ? new Date(a.pubDate) : null,
          });
          seenTitleSource.add(titleSourceKey);
          existingTitleSource.set(titleSourceKey, {
            id: googleByTitle.id,
            url: normUrl,
            is_direct: true,
          });
          continue;
        }
      }
      seenTitleSource.add(titleSourceKey);
      toUpsert.push({
        url: normUrl,
        title: a.title,
        description: (a as { description?: string }).description ?? null,
        top_image_url: (a as { imageUrl?: string }).imageUrl ?? null,
        published_at: a.pubDate ? new Date(a.pubDate) : null,
        source_id: sourceId,
        category: (a as { category?: string }).category ?? 'General',
      });
    }

    totalTrashFiltered += trashFiltered;
    if (trashFiltered > 0) {
      console.log(`[live-collect] Filtered ${trashFiltered} trash articles`);
    }

    if (toUpsert.length > 0) {
      for (const art of toUpsert) {
        const key = `${art.source_id}::${normalizeTitle(art.title)}`;
        if (existingTitleSource.has(key)) {
          skippedDbDuplicates += 1;
          continue;
        }
        const created = await prisma.article.upsert({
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
        existingTitleSource.set(key, {
          id: created.id,
          url: created.url,
          is_direct: !created.url.includes('news.google.com'),
        });
        totalInserted += 1;
      }
    }

    for (const override of toOverride) {
      await prisma.article.update({
        where: { id: override.existingId },
        data: {
          url: override.url,
          title: override.title,
          description: override.description,
          top_image_url: override.top_image_url,
          published_at: override.published_at,
        },
      });
      const key = `${override.source_id}::${normalizeTitle(override.title)}`;
      existingTitleSource.set(key, {
        id: override.existingId,
        url: override.url,
        is_direct: true,
      });
      totalOverrides += 1;
    }
  }

  process.stdout.write('\n');
  const uniqueNew = seenLinks.size;
  const duration = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`[live-collect] Fetched ${totalFetched} articles, ${uniqueNew} new, ${totalTrashFiltered} trash filtered`);
  console.log(`[live-collect] Done in ${duration}s | inserted: ${totalInserted}, overrides (Google→Direct): ${totalOverrides}`);
  if (skippedDbDuplicates > 0) {
    console.log(`[live-collect] Skipped ${skippedDbDuplicates} title+source duplicates`);
  }
  if (existingGoogleNewsCount > 0 || overrideDebug.incomingDirect > 0) {
    console.log(
      `[live-collect] Override debug: ${existingGoogleNewsCount} existing Google News (candidates), ${overrideDebug.incomingDirect} incoming direct (lookups); ${overrideDebug.lookupFoundExisting} lookups found existing row; ${overrideDebug.overridePathTaken} override path taken. ` +
        (totalOverrides === 0 && existingGoogleNewsCount > 0 && overrideDebug.incomingDirect > 0
          ? "Reason 0 overrides: lookup key is source_id::normalizeTitle(title)—incoming direct has different source_id than Google News so we never match."
          : '')
    );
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
