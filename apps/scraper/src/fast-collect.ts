/**
 * High-velocity "dumb" harvester: 10k+ articles as fast as possible.
 * No LLM. Wide-net discovery, max concurrency, createMany with topic PENDING.
 */
import 'dotenv/config';
import pLimit from 'p-limit';
import { prisma, DiscoveryMethod } from '../../../packages/db/src';
import {
  buildGoogleNewsRssUrls,
  parseGoogleNewsRssXml,
  type DateRange,
} from './lib/scrapers/google-news-rss';
import type { ArticleOutput } from './types';

const RSS_TIMEOUT_MS = 5000;
const CONCURRENCY = 10;
const CONCURRENCY_HALF = 5;
const BACKOFF_AFTER_429_MS = 30_000;
const DASHBOARD_INTERVAL_MS = 5000;
const BURST_SIZE = 10;

/** At least 10 keywords per category: Hebrew terms, politicians, sports, cities, tech. */
const topicSeeds: Record<string, string[]> = {
  'Military / Security': [
    'צה"ל',
    'חיל האוויר',
    'מלחמה',
    'פיקוד העורף',
    'חמאס',
    'חיזבאללה',
    'גדוד',
    'מבצע',
    'טנק',
    'רקטות',
    'מגן',
  ],
  Politics: [
    'כנסת',
    'ממשלה',
    'נתניהו',
    'חקיקה',
    'בנט',
    'לפיד',
    'גנץ',
    'הרצוג',
    'קואליציה',
    'אופוזיציה',
    'ח"כ',
  ],
  Economy: [
    'בנק ישראל',
    'ריבית',
    'כלכלה',
    'אינפלציה',
    'בורסה',
    'דירה',
    'משכנתא',
    'שקל',
    'עבודה',
    'משכורות',
    'מחירים',
  ],
  Technology: [
    'הייטק',
    'סטארטאפ',
    'טכנולוגיה',
    'בינה מלאכותית',
    'AI',
    'אפל',
    'גוגל',
    'מייקרוסופט',
    'חדשנות',
    'אפליקציה',
    'סיליקון ואדי',
  ],
  Cyber: [
    'סייבר',
    'האקרים',
    'נוזקה',
    'אבטחת מידע',
    'רansomware',
    'דליפת מידע',
    'פישינג',
    'אבטחת סייבר',
    'פריצה',
  ],
  Sports: [
    'כדורגל',
    'כדורסל',
    'ליגת העל',
    'מכבי תל אביב',
    'הפועל',
    'בני יהודה',
    'מכבי חיפה',
    'מכבי פתח תקווה',
    'אלופת',
    'גביע',
    'נבחרת',
  ],
  Health: [
    'משרד הבריאות',
    'רופא',
    'בית חולים',
    'תרופה',
    'קורונה',
    'חיסון',
    'מחלה',
    'בריאות',
    'רפואה',
    'קופת חולים',
  ],
  Environment: [
    'אקלים',
    'התחממות גלובלית',
    'סביבה',
    'זיהום',
    'מחזור',
    'אנרגיה מתחדשת',
    'שמש',
    'טבע',
  ],
  Crime: [
    'משטרה',
    'מעצר',
    'פלילי',
    'בית משפט',
    'חקירה',
    'תאונה',
    'רצח',
    'שוד',
  ],
  International: [
    'ארה"ב',
    'אירופה',
    'או"ם',
    'חוץ',
    'טראמפ',
    'ביידן',
    'אוקראינה',
    'רוסיה',
    'נאט"ו',
  ],
  'Society / Culture': [
    'חינוך',
    'תרבות',
    'אקדמיה',
    'רווחה',
    'סטודנטים',
    'אוניברסיטה',
    'קולנוע',
    'מוזיקה',
  ],
  'Transportation / Infrastructure': [
    'תחבורה ציבורית',
    'רכבת',
    'כביש',
    'תשתיות',
    'פקק',
    'אוטובוס',
    'רכבת ישראל',
    'כביש 6',
  ],
};

const USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Edge/120.0.0.0',
  'Mozilla/5.0 (compatible; NewsAggregator/1.0)',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0',
];

class RateLimit429Error extends Error {
  constructor() {
    super('429 Too Many Requests');
    this.name = 'RateLimit429Error';
  }
}

function formatDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Last 30 days as daily after/before windows. */
function getDateWindows(): DateRange[] {
  const windows: DateRange[] = [];
  const dayMs = 24 * 60 * 60 * 1000;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (let i = 0; i < 30; i++) {
    const before = new Date(today.getTime() - i * dayMs);
    const after = new Date(today.getTime() - (i + 1) * dayMs);
    windows.push({ after: formatDate(after), before: formatDate(before) });
  }
  return windows;
}

/** All (keyword, dateRange) pairs for permutation. */
function buildPermutationList(): Array<{ keyword: string; dateRange: DateRange }> {
  const windows = getDateWindows();
  const list: Array<{ keyword: string; dateRange: DateRange }> = [];
  for (const keywords of Object.values(topicSeeds)) {
    for (const keyword of keywords) {
      for (const dateRange of windows) {
        list.push({ keyword, dateRange });
      }
    }
  }
  return list;
}

let uaIndex = 0;
function nextUserAgent(): string {
  const ua = USER_AGENTS[uaIndex % USER_AGENTS.length];
  uaIndex += 1;
  return ua;
}

/** Fetch one RSS URL with 5s timeout and rotating UA. Throws RateLimit429Error on 429. */
async function fetchOneRss(
  url: string,
  dateRange: DateRange
): Promise<ArticleOutput[]> {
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
    return parseGoogleNewsRssXml(xml, { dateRange });
  } catch (err) {
    clearTimeout(timeoutId);
    if (err instanceof RateLimit429Error) throw err;
    return [];
  }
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

async function main(): Promise<void> {
  const startTime = Date.now();
  const googleNewsSource = await ensureGoogleNewsSource();
  const sourceId = googleNewsSource.id;

  const permutation = buildPermutationList();
  const globalSeenSet = new Set<string>();
  let totalInserted = 0;
  let activeRequests = 0;
  let lastTotalInserted = 0;
  let lastSpeedTime = Date.now();
  let articlesPerSec = 0;
  const limitFull = pLimit(CONCURRENCY);
  const limitHalf = pLimit(CONCURRENCY_HALF);
  let useHalfSpeed = false;

  async function runOne(item: { keyword: string; dateRange: DateRange }): Promise<ArticleOutput[]> {
    activeRequests += 1;
    try {
      const urls = buildGoogleNewsRssUrls(
        { queries: [item.keyword] },
        item.dateRange
      );
      const url = urls[0];
      if (!url) return [];
      return await fetchOneRss(url, item.dateRange);
    } catch (err) {
      if (err instanceof RateLimit429Error) throw err;
      return [];
    } finally {
      activeRequests -= 1;
    }
  }

  /** Dashboard every 5s. */
  const dashboardInterval = setInterval(async () => {
    const [total, pending] = await Promise.all([
      prisma.article.count(),
      prisma.article.count({ where: { topic: 'PENDING' } }),
    ]).catch(() => [0, 0] as const);

    const now = Date.now();
    const elapsed = (now - lastSpeedTime) / 1000;
    if (elapsed >= 1) {
      articlesPerSec = (totalInserted - lastTotalInserted) / elapsed;
      lastTotalInserted = totalInserted;
      lastSpeedTime = now;
    }
    const speedStr = articlesPerSec > 0 ? articlesPerSec.toFixed(1) : '0';
    console.log(
      `[COLLECTOR] Total in DB: ${total} | PENDING: ${pending} | Speed: ${speedStr} art/sec | Active Requests: ${activeRequests}`
    );
  }, DASHBOARD_INTERVAL_MS);

  try {
    for (let i = 0; i < permutation.length; i += BURST_SIZE) {
      const batch = permutation.slice(i, i + BURST_SIZE);
      const limiter = useHalfSpeed ? limitHalf : limitFull;
      const tasks = batch.map((item) =>
        limiter(async () => {
          try {
            return await runOne(item);
          } catch (err) {
            if (err instanceof RateLimit429Error) {
              useHalfSpeed = true;
              await new Promise((r) => setTimeout(r, BACKOFF_AFTER_429_MS));
            }
            return [];
          }
        })
      );

      const results = await Promise.all(tasks);
      const flat = results.flat();
      const toInsert: Array<{
        url: string;
        title: string;
        content_plain: string;
        published_at: Date | null;
        source_id: string;
        topic: string;
      }> = [];
      for (const a of flat) {
        if (globalSeenSet.has(a.link)) continue;
        globalSeenSet.add(a.link);
        toInsert.push({
          url: a.link,
          title: a.title,
          content_plain: '',
          published_at: a.pubDate ? new Date(a.pubDate) : null,
          source_id: sourceId,
          topic: 'PENDING',
        });
      }
      if (toInsert.length > 0) {
        const result = await prisma.article.createMany({
          data: toInsert,
          skipDuplicates: true,
        });
        totalInserted += result.count;
      }
    }
  } finally {
    clearInterval(dashboardInterval);
  }

  const total = await prisma.article.count();
  const pending = await prisma.article.count({ where: { topic: 'PENDING' } });
  const duration = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(
    `[COLLECTOR] Done in ${duration}s | Total in DB: ${total} | PENDING: ${pending} | Inserted this run: ${totalInserted}`
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
