"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * Hyper-Optimized Producer-Consumer ML Harvester
 * Semantic grounding (category definitions), llama3.2:1b, createMany bulk insert, O(1) deduplication.
 */
require("dotenv/config");
const ollama_1 = __importDefault(require("ollama"));
const src_1 = require("../../../../packages/db/src");
const logger_1 = require("../lib/logger");
const google_news_rss_1 = require("../lib/scrapers/google-news-rss");
const OLLAMA_TAGS_URL = 'http://127.0.0.1:11434/api/tags';
const FETCH_DELAY_MS = 1500;
const BATCH_SIZE = 20;
const MAX_QUEUE_BACKPRESSURE = 200;
const MAX_PER_TOPIC = 300;
const OLLAMA_MODEL = process.env.OLLAMA_MODEL ?? 'llama3.2:1b';
const VALID_CATEGORIES = [
    'Military / Security',
    'Politics',
    'Economy',
    'Technology',
    'Cyber',
    'Sports',
    'Health',
    'Environment',
    'Crime',
    'International',
    'Society / Culture',
    'Transportation / Infrastructure',
];
const VALID_CATEGORIES_SET = new Set(VALID_CATEGORIES);
const CATEGORY_DEFINITIONS = {
    'Military / Security': 'Articles about the IDF, military operations, strikes, defense forces, war, terrorism, Hamas, Hezbollah.',
    Politics: 'Government decisions, elections, politicians, laws, parliament, Knesset, Prime Minister.',
    Economy: 'Banks, markets, inflation, business, companies, finance, interest rates, real estate prices.',
    Technology: 'Startups, AI, software, hardware, high-tech industry, apps, gadgets.',
    Cyber: 'Hackers, data breaches, malware, ransomware, information security, cyber attacks.',
    Sports: 'Games, teams, matches, leagues, athletes, soccer, basketball, Olympics.',
    Health: 'Hospitals, diseases, doctors, medical research, Ministry of Health, medications.',
    Environment: 'Climate change, global warming, pollution, recycling, nature, weather extremes.',
    Crime: 'Police, arrests, investigations, court, murder, robbery, criminal underworld.',
    International: 'US politics, Europe, UN, foreign affairs, global conflicts outside Israel.',
    'Society / Culture': 'Education, academia, welfare, entertainment, movies, music, celebrities.',
    'Transportation / Infrastructure': 'Public transit, trains, buses, roads, highways, construction, traffic.',
};
const topicSeeds = {
    'Military / Security': ['צה"ל', 'חיל האוויר', 'מלחמה', 'פיקוד העורף'],
    Politics: ['כנסת', 'ממשלה', 'נתניהו', 'חקיקה'],
    Economy: ['בנק ישראל', 'ריבית', 'כלכלה', 'אינפלציה'],
    Technology: ['הייטק', 'סטארטאפ', 'טכנולוגיה', 'בינה מלאכותית'],
    Cyber: ['סייבר', 'האקרים', 'נוזקה', 'אבטחת מידע'],
    Sports: ['כדורגל', 'כדורסל', 'ליגת העל', 'מכבי'],
    Health: ['משרד הבריאות', 'רופא', 'בית חולים', 'תרופה'],
    Environment: ['אקלים', 'התחממות גלובלית', 'סביבה', 'זיהום'],
    Crime: ['משטרה', 'מעצר', 'פלילי', 'בית משפט'],
    International: ['ארה"ב', 'אירופה', 'או"ם', 'חוץ'],
    'Society / Culture': ['חינוך', 'תרבות', 'אקדמיה', 'רווחה'],
    'Transportation / Infrastructure': ['תחבורה ציבורית', 'רכבת', 'כביש', 'תשתיות'],
};
const SYSTEM_PROMPT = `You are a strict JSON-only Hebrew news classifier.
Your job is to read headlines and map each ID to EXACTLY ONE category.

CATEGORIES AND DEFINITIONS:
${Object.entries(CATEGORY_DEFINITIONS)
    .map(([k, v]) => `- ${k}: ${v}`)
    .join('\n')}

RULES:
1. Choose the category that best fits the headline based on the definitions.
2. DO NOT invent categories. DO NOT return 'News'.
3. Return ONLY a valid JSON object mapping ID to the exact category string.

EXAMPLE INPUT:
1: צה"ל תקף מטרות בעזה הלילה
2: בנק ישראל העלה את הריבית במשק
3: פקקים כבדים בכביש החוף עקב תאונה

EXAMPLE OUTPUT:
{
  "1": "Military / Security",
  "2": "Economy",
  "3": "Transportation / Infrastructure"
}`;
function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
function formatDate(d) {
    return d.toISOString().slice(0, 10);
}
function getDateWindows() {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const dayMs = 24 * 60 * 60 * 1000;
    return [
        { after: formatDate(new Date(today.getTime() - 7 * dayMs)), before: formatDate(today) },
        { after: formatDate(new Date(today.getTime() - 14 * dayMs)), before: formatDate(new Date(today.getTime() - 7 * dayMs)) },
        { after: formatDate(new Date(today.getTime() - 21 * dayMs)), before: formatDate(new Date(today.getTime() - 14 * dayMs)) },
    ];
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
async function checkOllamaHealth() {
    try {
        const res = await fetch(OLLAMA_TAGS_URL, { signal: AbortSignal.timeout(5000) });
        if (!res.ok) {
            console.error('❌ Ollama is not running! Open a new terminal and run: ollama serve or ollama run llama3.2:1b');
            process.exit(1);
        }
    }
    catch (err) {
        const cause = err && typeof err === 'object' && 'cause' in err ? err.cause : null;
        const code = (err && typeof err === 'object' && 'code' in err ? err.code : null) ??
            (cause && typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : null);
        const isConnectionError = code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'ETIMEDOUT' ||
            (typeof err.message === 'string' && err.message.includes('ECONNREFUSED'));
        if (isConnectionError) {
            console.error('❌ Ollama is not running! Open a new terminal and run: ollama serve or ollama run llama3.2:1b');
            process.exit(1);
        }
        throw err;
    }
}
async function loadTopicCounts() {
    const counts = {};
    for (const topic of VALID_CATEGORIES)
        counts[topic] = 0;
    const rows = await src_1.prisma.article.groupBy({
        by: ['category'],
        where: { category: { not: null } },
        _count: { id: true },
    });
    for (const row of rows) {
        if (row.category && VALID_CATEGORIES_SET.has(row.category))
            counts[row.category] = row._count.id ?? 0;
    }
    return counts;
}
/** Load all existing titles and URLs into a Set for O(1) deduplication. */
async function loadGlobalSeen() {
    const seen = new Set();
    const rows = await src_1.prisma.article.findMany({ select: { title: true, url: true } });
    for (const r of rows) {
        seen.add(r.title);
        seen.add(r.url);
    }
    return seen;
}
function allTopicsFull(counts) {
    return VALID_CATEGORIES.every((t) => counts[t] >= MAX_PER_TOPIC);
}
/** Classify batch via Ollama; returns id -> category. Retries once on parse failure. */
async function classifyBatch(batch) {
    const userPrompt = `Classify these articles (return JSON only):\n${JSON.stringify(batch)}`;
    const response = await ollama_1.default.chat({
        model: OLLAMA_MODEL,
        messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: userPrompt },
        ],
        format: 'json',
    });
    const raw = (response.message?.content ?? '{}').trim();
    // Strip possible markdown code fence
    const jsonStr = raw.replace(/^```\w*\n?/, '').replace(/\n?```$/, '');
    let parsed;
    try {
        parsed = JSON.parse(jsonStr);
    }
    catch {
        throw new Error(`Ollama returned invalid JSON: ${raw.slice(0, 200)}`);
    }
    return parsed;
}
async function main() {
    const start = Date.now();
    await checkOllamaHealth();
    const sourceNameToDbId = new Map();
    // Phase 1: Global state
    const topicCounts = await loadTopicCounts();
    const globalSeen = await loadGlobalSeen();
    const candidateQueue = [];
    const windows = getDateWindows();
    let producerDone = false;
    let totalInserted = 0;
    // Phase 2: Producer (background fetcher)
    async function startProducer() {
        while (!allTopicsFull(topicCounts)) {
            const topicsNeeding = VALID_CATEGORIES.filter((t) => topicCounts[t] < MAX_PER_TOPIC);
            if (topicsNeeding.length === 0)
                break;
            const topic = topicsNeeding[Math.floor(Math.random() * topicsNeeding.length)];
            const seeds = topicSeeds[topic];
            const keyword = seeds[Math.floor(Math.random() * seeds.length)];
            for (const dateRange of windows) {
                try {
                    const batches = await (0, google_news_rss_1.fetchGoogleNewsRssOutput)({ queries: [keyword] }, { dateRange, fetchFullArticle: false, concurrency: 1 });
                    const articles = (0, google_news_rss_1.flattenBatches)(batches);
                    for (const a of articles) {
                        if (globalSeen.has(a.title) || globalSeen.has(a.link))
                            continue;
                        candidateQueue.push(a);
                        globalSeen.add(a.title);
                        globalSeen.add(a.link);
                    }
                }
                catch (err) {
                    logger_1.logger.warn({ err, keyword }, 'Producer fetch failed');
                }
            }
            if (candidateQueue.length > MAX_QUEUE_BACKPRESSURE) {
                while (candidateQueue.length > MAX_QUEUE_BACKPRESSURE && !allTopicsFull(topicCounts)) {
                    await delay(500);
                }
            }
            await delay(FETCH_DELAY_MS);
        }
        producerDone = true;
    }
    // Phase 3 & 4: Consumer (Ollama batching + bulk DB sink)
    async function startConsumer() {
        while (!producerDone || candidateQueue.length > 0) {
            const canTake = Math.min(BATCH_SIZE, candidateQueue.length);
            if (canTake < BATCH_SIZE && !producerDone) {
                await delay(300);
                continue;
            }
            if (canTake === 0)
                break;
            const batchArticles = candidateQueue.splice(0, canTake);
            const batch = batchArticles.map((a, idx) => ({
                id: String(idx + 1),
                text: `${a.title} - ${a.lede}`.trim(),
            }));
            const batchStart = Date.now();
            let results;
            try {
                results = await classifyBatch(batch);
            }
            catch (err) {
                logger_1.logger.warn({ err }, 'Classification failed, retrying batch once');
                try {
                    results = await classifyBatch(batch);
                }
                catch (err2) {
                    logger_1.logger.error({ err: err2 }, 'Classification retry failed');
                    candidateQueue.unshift(...batchArticles);
                    continue;
                }
            }
            const validToInsert = [];
            for (let j = 0; j < batchArticles.length; j++) {
                const id = String(j + 1);
                const category = results[id];
                const article = batchArticles[j];
                if (!category || !VALID_CATEGORIES_SET.has(category))
                    continue;
                if (topicCounts[category] >= MAX_PER_TOPIC)
                    continue;
                validToInsert.push({ article, category });
            }
            // Ensure Source rows exist for any new publishers in this batch.
            const uniqueSourceNames = [
                ...new Set(validToInsert.map(({ article }) => normalizeSourceName(article.source))),
            ];
            const newSourceNames = uniqueSourceNames.filter((name) => !sourceNameToDbId.has(name));
            if (newSourceNames.length > 0) {
                const sourceHomepages = new Map();
                for (const { article } of validToInsert) {
                    const name = normalizeSourceName(article.source);
                    if (sourceHomepages.has(name))
                        continue;
                    try {
                        const u = new URL(article.link);
                        sourceHomepages.set(name, u.origin);
                    }
                    catch {
                        // ignore
                    }
                }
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
                    select: { id: true, name: true },
                });
                for (const s of insertedSources) {
                    sourceNameToDbId.set(s.name, s.id);
                }
            }
            const data = validToInsert.map(({ article, category }) => {
                const name = normalizeSourceName(article.source);
                const sourceId = sourceNameToDbId.get(name);
                if (!sourceId) {
                    throw new Error(`Missing Source row for ${name}`);
                }
                return {
                    url: article.link,
                    title: article.title,
                    published_at: article.pubDate ? new Date(article.pubDate) : new Date(),
                    source_id: sourceId,
                    category,
                };
            });
            let inserted = 0;
            if (data.length > 0) {
                const result = await src_1.prisma.article.createMany({
                    data,
                    skipDuplicates: true,
                });
                inserted = result.count;
                totalInserted += inserted;
            }
            // Reload counts from DB so we stay accurate after skipDuplicates
            const freshCounts = await loadTopicCounts();
            for (const t of VALID_CATEGORIES)
                topicCounts[t] = freshCounts[t];
            const time = ((Date.now() - batchStart) / 1000).toFixed(2);
            const countsStr = VALID_CATEGORIES.map((c) => `${c.split(' ')[0]}=${topicCounts[c] ?? 0}/300`).join(' ');
            console.log(`[Batch ${time}s] Queue: ${candidateQueue.length} | Inserted: ${inserted}/${batchArticles.length} | ${countsStr}`);
        }
    }
    await Promise.all([startProducer(), startConsumer()]);
    const duration = ((Date.now() - start) / 1000).toFixed(1);
    console.log(`[seed-harvest] Done in ${duration}s | total inserted=${totalInserted} | ${JSON.stringify(topicCounts)}`);
    logger_1.logger.info({ durationSec: parseFloat(duration), totalInserted, topicCounts }, 'Seed harvest complete');
}
main()
    .catch((err) => {
    logger_1.logger.error({ err }, 'Seed harvest failed');
    process.exitCode = 1;
})
    .finally(() => src_1.prisma.$disconnect());
