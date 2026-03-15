"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const p_limit_1 = __importDefault(require("p-limit"));
const src_1 = require("../../../packages/db/src");
const google_news_rss_1 = require("./lib/scrapers/google-news-rss");
const RSS_TIMEOUT_MS = 8000;
const CONCURRENCY = 15;
const CONCURRENCY_HALF = 5;
const BACKOFF_AFTER_429_MS = 30000;
const DASHBOARD_INTERVAL_MS = 3000;
const BURST_SIZE = 20;
const topicSeeds = {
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
function normalizeUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim())
        return rawUrl || '';
    let u = rawUrl.trim();
    const q = u.indexOf('?');
    if (q !== -1)
        u = u.slice(0, q);
    return u.replace(/\/+$/, '') || u;
}
function formatDate(d) {
    return d.toISOString().slice(0, 10);
}
function getDateWindows() {
    const windows = [];
    const dayMs = 24 * 60 * 60 * 1000;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    for (let i = 0; i < 90; i++) {
        const before = new Date(today.getTime() - i * dayMs);
        const after = new Date(today.getTime() - (i + 1) * dayMs);
        windows.push({ after: formatDate(after), before: formatDate(before) });
    }
    return windows;
}
function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}
function buildPermutationList() {
    const windows = getDateWindows();
    const list = [];
    for (const url of TOPIC_URLS) {
        list.push({ type: 'topic', url });
    }
    for (const [category, keywords] of Object.entries(topicSeeds)) {
        for (const keyword of keywords) {
            for (const dateRange of windows) {
                list.push({ type: 'search', keyword, category, dateRange });
            }
        }
    }
    return list;
}
let uaIndex = 0;
function nextUserAgent() {
    const ua = USER_AGENTS[uaIndex % USER_AGENTS.length];
    uaIndex += 1;
    return ua;
}
async function fetchOneRss(url) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), RSS_TIMEOUT_MS);
    try {
        const res = await fetch(url, {
            signal: controller.signal,
            headers: { 'User-Agent': nextUserAgent() },
        });
        clearTimeout(timeoutId);
        if (res.status === 429)
            throw new RateLimit429Error();
        if (!res.ok) {
            return [];
        }
        const xml = await res.text();
        const parsed = await (0, google_news_rss_1.parseGoogleNewsRssXml)(xml);
        return parsed;
    }
    catch (err) {
        clearTimeout(timeoutId);
        if (err instanceof RateLimit429Error)
            throw err;
        return [];
    }
}
function normalizeSourceName(raw) {
    return (raw || 'Unknown').trim() || 'Unknown';
}
function sourceNameToId(name) {
    const slug = name
        .trim()
        .toLowerCase()
        .replace(/\s+/g, '-')
        .replace(/[^a-z0-9\u0590-\u05ff\-]/g, '');
    return slug ? `source-${slug}` : 'source-unknown';
}
async function main() {
    const startTime = Date.now();
    const sourceNameToDbId = new Map();
    const permutation = buildPermutationList();
    console.log(`[COLLECTOR] Starting — ${permutation.length} total requests queued`);
    const globalSeenSet = new Set();
    let totalInserted = 0;
    let totalFetched = 0;
    let totalRequests = 0;
    let activeRequests = 0;
    let errorCount = 0;
    let lastTotalInserted = 0;
    let lastSpeedTime = Date.now();
    let articlesPerSec = 0;
    const limitFull = (0, p_limit_1.default)(CONCURRENCY);
    const limitHalf = (0, p_limit_1.default)(CONCURRENCY_HALF);
    let useHalfSpeed = false;
    const dashboardInterval = setInterval(async () => {
        const [total, pending] = await Promise.all([
            src_1.prisma.article.count(),
            src_1.prisma.article.count({ where: { category: 'PENDING' } }),
        ]).catch(() => [0, 0]);
        const now = Date.now();
        const elapsed = (now - lastSpeedTime) / 1000;
        if (elapsed >= 1) {
            articlesPerSec = (totalInserted - lastTotalInserted) / elapsed;
            lastTotalInserted = totalInserted;
            lastSpeedTime = now;
        }
        const speedStr = articlesPerSec > 0 ? articlesPerSec.toFixed(1) : '0';
        const progress = `${totalRequests}/${permutation.length}`;
        const elapsed2 = ((Date.now() - startTime) / 1000).toFixed(0);
        console.log(`[COLLECTOR] DB: ${total} | PENDING: ${pending} | Inserted: ${totalInserted} | Fetched: ${totalFetched} | Req: ${progress} | Speed: ${speedStr}/s | Active: ${activeRequests} | Errors: ${errorCount} | ${elapsed2}s`);
    }, DASHBOARD_INTERVAL_MS);
    try {
        for (let i = 0; i < permutation.length; i += BURST_SIZE) {
            const batch = permutation.slice(i, i + BURST_SIZE);
            const limiter = useHalfSpeed ? limitHalf : limitFull;
            const tasks = batch.map((item) => limiter(async () => {
                try {
                    activeRequests += 1;
                    let url = '';
                    if (item.type === 'topic') {
                        url = item.url;
                    }
                    else {
                        const urls = (0, google_news_rss_1.buildGoogleNewsRssUrls)({ queries: [item.keyword] }, item.dateRange);
                        url = urls[0];
                    }
                    if (!url)
                        return [];
                    totalRequests += 1;
                    const articles = await fetchOneRss(url);
                    totalFetched += articles.length;
                    return articles.map((a) => ({
                        ...a,
                        category: item.type === 'search' ? item.category : 'General',
                    }));
                }
                catch (err) {
                    if (err instanceof RateLimit429Error) {
                        console.warn(`[COLLECTOR] 429 — backing off ${BACKOFF_AFTER_429_MS / 1000}s`);
                        useHalfSpeed = true;
                        await new Promise((r) => setTimeout(r, BACKOFF_AFTER_429_MS));
                    }
                    else {
                        errorCount += 1;
                    }
                    return [];
                }
                finally {
                    activeRequests -= 1;
                }
            }));
            const results = await Promise.all(tasks);
            const flat = results.flat();
            // Derive a representative homepage URL per source from article links.
            const sourceHomepages = new Map();
            for (const a of flat) {
                const name = normalizeSourceName(a.source);
                if (sourceHomepages.has(name))
                    continue;
                try {
                    const u = new URL(a.link);
                    sourceHomepages.set(name, u.origin);
                }
                catch {
                    // ignore malformed URLs
                }
            }
            // BULK SOURCE PROCESSING
            const uniqueSourceNames = [...new Set(flat.map((a) => normalizeSourceName(a.source)))];
            const newSourceNames = uniqueSourceNames.filter((name) => !sourceNameToDbId.has(name));
            if (newSourceNames.length > 0) {
                const newSources = newSourceNames.map((name) => {
                    const id = sourceNameToId(name);
                    const homepage = sourceHomepages.get(name) ?? null;
                    return {
                        id,
                        name,
                        homepage_url: homepage,
                        discovery_method: src_1.DiscoveryMethod.GOOGLE_NEWS_RSS,
                        discovery_url: '',
                        article_url_pattern: '.*',
                    };
                });
                await src_1.prisma.source.createMany({
                    data: newSources,
                    skipDuplicates: true,
                });
                const insertedSources = await src_1.prisma.source.findMany({
                    where: { name: { in: newSourceNames } },
                    select: { id: true, name: true }
                });
                for (const s of insertedSources) {
                    sourceNameToDbId.set(s.name, s.id);
                }
            }
            const toInsert = [];
            for (const a of flat) {
                const normUrl = normalizeUrl(a.link);
                if (globalSeenSet.has(normUrl))
                    continue;
                globalSeenSet.add(normUrl);
                const normalizedName = normalizeSourceName(a.source);
                const sourceId = sourceNameToDbId.get(normalizedName);
                if (!sourceId) {
                    // Safety: if we somehow didn't create a Source row, skip instead of falling back to Google News.
                    return;
                }
                toInsert.push({
                    url: normUrl,
                    title: a.title,
                    published_at: a.pubDate ? new Date(a.pubDate) : new Date(),
                    source_id: sourceId,
                    category: a.category ?? 'General',
                });
            }
            if (toInsert.length > 0) {
                const result = await src_1.prisma.article.createMany({
                    data: toInsert,
                    skipDuplicates: true,
                });
                totalInserted += result.count;
            }
        }
    }
    finally {
        clearInterval(dashboardInterval);
    }
    const total = await src_1.prisma.article.count();
    const pending = await src_1.prisma.article.count({ where: { category: 'PENDING' } });
    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`[COLLECTOR] Done in ${duration}s | Total in DB: ${total} | PENDING: ${pending} | Inserted: ${totalInserted} | Fetched: ${totalFetched} | Errors: ${errorCount}`);
}
main()
    .catch((err) => {
    console.error('[COLLECTOR] Fatal error:', err);
    process.exitCode = 1;
})
    .finally(() => src_1.prisma.$disconnect());
