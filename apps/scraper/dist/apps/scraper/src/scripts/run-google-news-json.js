"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * Fetch articles from Google News RSS (sites and/or queries), extract content,
 * and output JSON batches of 50 for the embeddings/clustering pipeline.
 *
 * Env:
 *   GOOGLE_NEWS_SITES   Comma-separated domains (e.g. ynet.co.il,haaretz.co.il)
 *   GOOGLE_NEWS_QUERIES Comma-separated search queries (e.g. ישראל,ממשלה)
 *   If both unset, uses default Israeli top-stories feed.
 *
 * Output: NDJSON — one JSON array per line, each array has up to 50 articles.
 * Each article: { "title", "link", "pubDate", "lede", "source" }
 */
require("dotenv/config");
const google_news_rss_1 = require("../lib/scrapers/google-news-rss");
function parseList(envValue) {
    if (!envValue?.trim())
        return [];
    return envValue.split(',').map((s) => s.trim()).filter(Boolean);
}
async function main() {
    const sites = parseList(process.env.GOOGLE_NEWS_SITES);
    const queries = parseList(process.env.GOOGLE_NEWS_QUERIES);
    const input = sites.length > 0 || queries.length > 0 ? { sites, queries } : undefined;
    const batches = await (0, google_news_rss_1.fetchGoogleNewsRssOutput)(input, {
        fetchFullArticle: true,
        concurrency: parseInt(process.env.GOOGLE_NEWS_CONCURRENCY || '3', 10),
    });
    for (const batch of batches) {
        process.stdout.write(JSON.stringify(batch) + '\n');
    }
}
main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
});
