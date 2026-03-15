"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * Multi-threaded Local Refiner: High-IQ Model + Async DB Batching
 */
require("dotenv/config");
const p_limit_1 = __importDefault(require("p-limit"));
const ollama_1 = __importDefault(require("ollama"));
const src_1 = require("../../../../packages/db/src");
// Upgrade to Qwen 2.5 3B for native Hebrew comprehension
const OLLAMA_MODEL = process.env.OLLAMA_MODEL ?? 'qwen2.5:3b';
const TARGET_PER_CATEGORY = 300;
const BUFFER_SIZE = 100;
const CONCURRENCY = 4; // 4 is perfect for a 3B model on your CPU
const VALID_CATEGORIES = [
    'Military / Security', 'Politics', 'Economy', 'Technology', 'Cyber',
    'Sports', 'Health', 'Environment', 'Crime', 'International',
    'Society / Culture', 'Transportation / Infrastructure',
];
const VALID_CATEGORIES_SET = new Set(VALID_CATEGORIES);
const CATEGORY_LIST = VALID_CATEGORIES.join('\n- ');
// Strict Few-Shot Pattern Matching Prompt
const SYSTEM_PROMPT = `You are a strict text classifier. Map the Hebrew headline to EXACTLY ONE of these categories:
- ${CATEGORY_LIST}

EXAMPLES:
Headline: אפל משיקה מקבוק חדש עם שבב מתקדם
Category: Technology

Headline: צה"ל תקף מטרות חיזבאללה בדרום לבנון
Category: Military / Security

Headline: מדד המחירים לצרכן עלה בחצי אחוז
Category: Economy

Headline: מכבי תל אביב ניצחה בדרבי
Category: Sports

Headline: סילמן מבקשת מטראמפ: תטיל סנקציות
Category: Politics

Headline: ניסה לתבוע את גרושתו על 100 אלף ש'
Category: Society / Culture
`;
// --- ASYNC DB QUEUE (The Speed Hack) ---
let dbQueue = [];
async function flushDbQueue(force = false) {
    if (dbQueue.length === 0)
        return;
    if (!force && dbQueue.length < 20)
        return; // Wait until we have 20
    const batch = dbQueue.splice(0, dbQueue.length);
    const byCategory = {};
    for (const item of batch) {
        if (!byCategory[item.category])
            byCategory[item.category] = [];
        byCategory[item.category].push(item.id);
    }
    await Promise.all(Object.entries(byCategory).map(([category, ids]) => src_1.prisma.article.updateMany({
        where: { id: { in: ids } },
        data: { category },
    })));
}
// ---------------------------------------
async function loadQuota() {
    const quota = {};
    for (const c of VALID_CATEGORIES)
        quota[c] = 0;
    const rows = await src_1.prisma.article.groupBy({
        by: ['category'],
        where: { category: { not: null, in: VALID_CATEGORIES } },
        _count: { id: true },
    });
    for (const row of rows) {
        if (row.category && VALID_CATEGORIES_SET.has(row.category)) {
            quota[row.category] = row._count.id ?? 0;
        }
    }
    return quota;
}
function allCategoriesFull(quota) {
    return VALID_CATEGORIES.every((c) => quota[c] >= TARGET_PER_CATEGORY);
}
async function fetchPendingBuffer() {
    return src_1.prisma.article.findMany({
        where: { category: 'PENDING' },
        orderBy: { published_at: 'desc' },
        take: BUFFER_SIZE,
        select: { id: true, title: true },
    });
}
async function classifyOne(article) {
    const timerLabel = `ollama-${article.id.slice(0, 5)}`;
    console.time(timerLabel);
    const response = await ollama_1.default.chat({
        model: OLLAMA_MODEL,
        messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: `Headline: ${article.title}\nCategory:` },
        ],
        keep_alive: -1,
        options: {
            num_predict: 10,
            temperature: 0,
            num_thread: 8
        }
    });
    console.timeEnd(timerLabel);
    const content = response.message?.content ?? '';
    const raw = content.trim().replace(/^["']|["']$/g, '').split(/\s*[\n\r]\s*/)[0]?.trim() ?? '';
    if (!raw)
        return 'REJECTED';
    if (VALID_CATEGORIES_SET.has(raw))
        return raw;
    const byLen = [...VALID_CATEGORIES].sort((a, b) => b.length - a.length);
    const match = byLen.find((c) => raw.includes(c));
    return match ?? 'REJECTED';
}
function quotaStatus(category, quota) {
    if (category === 'REJECTED' || category === 'SURPLUS')
        return category;
    const n = quota[category] ?? 0;
    const short = category.split(' ')[0];
    return n >= TARGET_PER_CATEGORY ? `${short} FULL` : `${short} ${n}/${TARGET_PER_CATEGORY}`;
}
async function classifyAndSave(article, quota) {
    const category = await classifyOne(article);
    let topic;
    if (category === 'REJECTED') {
        topic = 'REJECTED';
    }
    else if (quota[category] >= TARGET_PER_CATEGORY) {
        topic = 'SURPLUS';
    }
    else {
        topic = category;
        quota[category] += 1;
    }
    // Push to async queue instead of awaiting DB directly
    dbQueue.push({ id: article.id, category: topic });
    flushDbQueue(); // Will only actually flush if length >= 20
    const headline = article.title.slice(0, 40).padEnd(40, ' ');
    const status = topic === 'REJECTED' || topic === 'SURPLUS' ? topic : quotaStatus(topic, quota);
    console.log(`[⚡] ${topic.padEnd(20, ' ')} | ${headline} | ${status}`);
}
async function main() {
    console.log('[REFINER] Loading quota...');
    const quota = await loadQuota();
    if (allCategoriesFull(quota)) {
        console.log('[REFINER] All 12 categories already at 300. Nothing to do.');
        return;
    }
    const limit = (0, p_limit_1.default)(CONCURRENCY);
    while (!allCategoriesFull(quota)) {
        console.log('[REFINER] Fetching next buffer...');
        const buffer = await fetchPendingBuffer();
        if (buffer.length === 0)
            break;
        await Promise.all(buffer.map((article) => limit(() => classifyAndSave(article, quota))));
    }
    // Final DB flush for any remaining items
    await flushDbQueue(true);
    console.log('[REFINER] Done.');
}
main().catch(console.error);
