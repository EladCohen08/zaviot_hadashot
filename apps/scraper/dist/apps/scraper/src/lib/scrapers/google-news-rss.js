"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildGoogleNewsRssUrls = buildGoogleNewsRssUrls;
exports.parseGoogleNewsRssXml = parseGoogleNewsRssXml;
exports.fetchGoogleNewsRssOutput = fetchGoogleNewsRssOutput;
exports.flattenBatches = flattenBatches;
const rss_parser_1 = __importDefault(require("rss-parser"));
const p_limit_1 = __importDefault(require("p-limit"));
const logger_1 = require("../logger");
const url_rules_1 = require("./url-rules");
const BASE_RSS = 'https://news.google.com/rss';
const DEFAULT_FEED_URL = `${BASE_RSS}?hl=iw&gl=IL&ceid=IL:iw`;
const SEARCH_RSS = `${BASE_RSS}/search`;
const REQUEST_TIMEOUT_MS = 15000;
const UNFURL_TIMEOUT_MS = 5000;
const UNFURL_CONCURRENCY = 8;
const RSS_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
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
function parseTitle(title) {
    const lastDash = title.lastIndexOf(' - ');
    if (lastDash > 0) {
        return {
            headline: title.slice(0, lastDash).trim(),
            source: title.slice(lastDash + 3).trim(),
        };
    }
    return { headline: title.trim(), source: 'Unknown' };
}
function buildSearchParams(q, dateRange) {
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
function buildGoogleNewsRssUrls(input, dateRange) {
    const sites = input?.sites?.filter((s) => s?.trim()) ?? [];
    const queries = input?.queries?.filter((q) => q?.trim()) ?? [];
    if (sites.length === 0 && queries.length === 0) {
        return [DEFAULT_FEED_URL];
    }
    const urls = [];
    for (const domain of sites) {
        const q = `site:${domain.trim()}`;
        urls.push(`${SEARCH_RSS}?${buildSearchParams(q, dateRange)}`);
    }
    for (const query of queries) {
        urls.push(`${SEARCH_RSS}?${buildSearchParams(query.trim(), dateRange)}`);
    }
    return [...new Set(urls)];
}
function normalizeTitleForDedup(title) {
    return title.toLowerCase().replace(/\s+/g, ' ').trim();
}
async function unfurlGoogleNewsLinks(items) {
    const limit = (0, p_limit_1.default)(UNFURL_CONCURRENCY);
    const tasks = [];
    for (const item of items) {
        const link = item.link ??
            (typeof item.guid === 'string'
                ? item.guid
                : item.guid?.value ?? '');
        if (!link || !link.includes('news.google.com'))
            continue;
        tasks.push(limit(async () => {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), UNFURL_TIMEOUT_MS);
            try {
                const res = await fetch(link, {
                    signal: controller.signal,
                });
                clearTimeout(timeoutId);
                const finalUrl = res.url || link;
                return { original: link, final: finalUrl };
            }
            catch (err) {
                clearTimeout(timeoutId);
                logger_1.logger.warn({ err, link }, 'Failed to unfurl Google News link, keeping original');
                return { original: link, final: link };
            }
        }));
    }
    const map = new Map();
    if (tasks.length === 0)
        return map;
    const results = await Promise.all(tasks);
    for (const res of results) {
        if (!res)
            continue;
        // Only set if we actually got a different URL or it is the first time
        if (!map.has(res.original)) {
            map.set(res.original, res.final);
        }
    }
    return map;
}
async function parseGoogleNewsRssXml(xml) {
    const parser = new rss_parser_1.default({});
    let feed;
    try {
        feed = await parser.parseString(xml);
    }
    catch (err) {
        logger_1.logger.error({ err }, 'Failed to parse RSS XML string');
        return [];
    }
    const items = (feed.items ?? []);
    const unfurled = await unfurlGoogleNewsLinks(items);
    const uniqueItemsMap = new Map();
    const seenTitles = new Set();
    for (const item of items) {
        let link = item.link ??
            (typeof item.guid === 'string'
                ? item.guid
                : item.guid?.value ?? '');
        if (link && unfurled.has(link)) {
            link = unfurled.get(link) ?? link;
        }
        if (!link || uniqueItemsMap.has(link))
            continue;
        const titleStr = item.title ?? '';
        const normTitle = normalizeTitleForDedup(titleStr);
        if (seenTitles.has(normTitle))
            continue;
        seenTitles.add(normTitle);
        const { headline, source: sourceFromTitle } = parseTitle(titleStr);
        const rawSource = item.creator ?? item.source ?? sourceFromTitle;
        const rawSourceLower = (rawSource ?? '').toLowerCase();
        if (SPAM_BLACKLIST.some((sub) => rawSourceLower.includes(sub)))
            continue;
        const isKnownSource = Array.from(url_rules_1.ALLOWED_HEBREW_SOURCES).some((allowed) => rawSource && rawSource.includes(allowed));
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
async function fetchGoogleNewsRssOutput(input, options = {}) {
    const urls = buildGoogleNewsRssUrls(input, options.dateRange);
    const allArticles = [];
    for (const feedUrl of urls) {
        try {
            const res = await fetch(feedUrl, { headers: { 'User-Agent': RSS_USER_AGENT } });
            const xml = await res.text();
            const articles = await parseGoogleNewsRssXml(xml);
            allArticles.push(...articles);
        }
        catch (err) {
            logger_1.logger.warn({ err, feedUrl }, 'Failed to fetch/parse Google News feed');
        }
    }
    const batches = [];
    for (let i = 0; i < allArticles.length; i += BATCH_SIZE) {
        batches.push(allArticles.slice(i, i + BATCH_SIZE));
    }
    return batches;
}
function flattenBatches(batches) {
    return batches.flat();
}
