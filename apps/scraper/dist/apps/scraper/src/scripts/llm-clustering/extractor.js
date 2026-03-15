"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const dbPath = path.resolve(__dirname, '../../../../../packages/db/src');
const { prisma } = require(dbPath);
// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const CATEGORY = process.env.CLUSTER_CATEGORY ?? 'Military / Security';
const WINDOW_HOURS = parseInt(process.env.WINDOW_HOURS ?? '6');
const MIN_ARTICLES = parseInt(process.env.MIN_ARTICLES ?? '15');
const MAX_ARTICLES = parseInt(process.env.MAX_ARTICLES ?? '40');
const LOOKBACK_DAYS = parseInt(process.env.LOOKBACK_DAYS ?? '30');
const MAX_STORIES = 60;
const MAX_ORPHANS = 20;
// ---------------------------------------------------------------------------
// Prompt builder
// ---------------------------------------------------------------------------
function buildPrompt(payload, category, windowStart, windowEnd) {
    return `You are a precise news event clustering engine for a Hebrew news dataset.

Your job is to group articles that describe THE EXACT SAME ATOMIC EVENT.

All articles below are from the category: "${category}"
Time window: ${windowStart} → ${windowEnd}

═══════════════════════════════════════════════════════════
THE WITNESS TEST (your only rule)
═══════════════════════════════════════════════════════════
Ask yourself: "If a single reporter was standing at the scene,
would they witness BOTH headlines happening at the exact same moment?"

  ✅ MATCH:
     A: "צה\\"ל תקף מחסני נשק של חיזבאללה בביירות"
     B: "פיצוצים בביירות: ישראל תקפה מחסנים בדרום העיר"
     → Same strike. Same moment. Same location. MATCH.

  ❌ NOT A MATCH (same topic, different event):
     A: "צה\\"ל תקף מחסני נשק של חיזבאללה בביירות"
     B: "צה\\"ל תקף עמדות חיזבאללה בדרום לבנון"
     → Two different strikes in two different places. NOT A MATCH.

  ❌ NOT A MATCH (same person, different story):
     A: "נתניהו נפגש עם טראמפ בוושינגטון"
     B: "נתניהו הודיע על הרחבת ההתנחלויות"
     → Same person, completely different events. NOT A MATCH.

  ❌ NOT A MATCH (same category, different events):
     A: "מכבי תל אביב ניצחה את מכבי חיפה 3-1"
     B: "הפועל באר שבע הפסידה לבני סכנין"
     → Both football. Different games. NOT A MATCH.

═══════════════════════════════════════════════════════════
YOUR INPUT
═══════════════════════════════════════════════════════════
You receive three lists:

  • "batch"   — new articles to classify (use article_index)
  • "orphans" — unmatched articles from previous batches, same category (use orphan_index)
  • "stories" — existing confirmed story clusters, same category (use story_index)

═══════════════════════════════════════════════════════════
YOUR OUTPUT — STRICT JSON ONLY
═══════════════════════════════════════════════════════════
Return ONLY a valid JSON object. No explanation. No markdown. No \`\`\`json fences.

Schema:
{
  "new_clusters": [
    {
      "title": "ATOMIC event title — specific, not a topic category",
      "article_indices": [0, 4],
      "orphan_indices": [2]
    }
  ],
  "matches": [
    { "article_index": 5, "story_index": 2 },
    { "orphan_index": 0, "story_index": 7 }
  ]
}

TITLE RULES:
  ❌ BAD (topic):  "מתיחות ביטחונית ביו\\"ש"
  ❌ BAD (vague):  "עדכוני לחימה בצפון"
  ✅ GOOD (event): "חיסול מפקד חיזבאללה בביירות בתקיפה ישראלית"
  ✅ GOOD (event): "ביידן הכריז על חבילת סיוע של 2 מיליארד דולר לאוקראינה"

MATCHING RULES:
  • batch article + story   → { article_index, story_index } in "matches"
  • orphan        + story   → { orphan_index, story_index } in "matches"
  • batch + batch           → new_cluster with article_indices
  • batch + orphan          → new_cluster with article_indices + orphan_indices
  • orphan + orphan         → new_cluster with orphan_indices only
  • No match found          → omit entirely (stays orphaned)

PRECISION OVER RECALL. When in doubt, do NOT match.

ONE FINAL CHECK before adding any cluster:
Can you point to a SINGLE specific moment in time this event occurred?
  ✅ "צה\\"ל תקף את נטנז בשעה X" — specific moment
  ❌ "שוק המניות ירד בגלל המלחמה" — ongoing trend, not an event
  ❌ "עובדים הוחלפו ע\\"י AI" — ongoing phenomenon, not an event

If you cannot point to a single moment — it is NOT a cluster, it is a topic.
A cluster title containing "ו" connecting two different things is almost always two events — reject it.

═══════════════════════════════════════════════════════════
PAYLOAD
═══════════════════════════════════════════════════════════
${JSON.stringify(payload, null, 2)}
`;
}
// ---------------------------------------------------------------------------
// Find best time window
// ---------------------------------------------------------------------------
async function findBestWindow(category) {
    const windowMs = WINDOW_HOURS * 60 * 60 * 1000;
    const lookbackMs = LOOKBACK_DAYS * 24 * 60 * 60 * 1000;
    const now = Date.now();
    const oldest = now - lookbackMs;
    const step = windowMs / 2;
    // Load visited days per category
    const visitedPath = path.join(__dirname, 'visited_windows.json');
    let visited = {};
    if (fs.existsSync(visitedPath)) {
        visited = JSON.parse(fs.readFileSync(visitedPath, 'utf-8'));
    }
    const visitedDays = new Set(visited[category] ?? []);
    let best = null;
    for (let end = now; end > oldest; end -= step) {
        const start = end - windowMs;
        const day = new Date(start).toISOString().slice(0, 10);
        if (visitedDays.has(day))
            continue;
        const count = await prisma.article.count({
            where: {
                category,
                is_gold: false,
                story_id: null,
                published_at: { gte: new Date(start), lte: new Date(end) }
            }
        });
        if (count >= MIN_ARTICLES) {
            best = { start: new Date(start), end: new Date(end), count };
            break;
        }
    }
    // Save visited day
    if (best) {
        const day = best.start.toISOString().slice(0, 10);
        visited[category] = [...new Set([...(visited[category] ?? []), day])];
        fs.writeFileSync(visitedPath, JSON.stringify(visited, null, 2));
    }
    return best;
}
// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
    console.log(`\n🔍 Looking for best ${WINDOW_HOURS}h window in category: "${CATEGORY}"`);
    console.log(`   Minimum articles required: ${MIN_ARTICLES}`);
    const window = await findBestWindow(CATEGORY);
    if (!window) {
        console.log(`\n⚠️  No window found with ≥ ${MIN_ARTICLES} articles in "${CATEGORY}".`);
        console.log(`   Try a different category or increase LOOKBACK_DAYS.`);
        console.log(`   Available categories: Military / Security, Economy, Politics, Technology, Sports`);
        console.log(`   Usage: CLUSTER_CATEGORY="Economy" npm run extract`);
        process.exit(0);
    }
    console.log(`\n✅ Found window: ${window.start.toISOString()} → ${window.end.toISOString()}`);
    console.log(`   Articles in window: ${window.count}`);
    // 1. Batch — unmatched articles in window
    const articles = await prisma.article.findMany({
        where: {
            category: CATEGORY,
            is_gold: false,
            story_id: null,
            published_at: { gte: window.start, lte: window.end }
        },
        take: MAX_ARTICLES,
        orderBy: { published_at: 'desc' },
        select: { id: true, title: true, published_at: true }
    });
    // 2. Stories — existing gold clusters for this category
    const stories = await prisma.story.findMany({
        where: {
            articles: {
                some: { category: CATEGORY }
            }
        },
        take: MAX_STORIES,
        orderBy: { updatedAt: 'desc' },
        select: { id: true, title: true }
    });
    // 3. Orphans — unmatched articles from same category, outside window
    const batchIds = new Set(articles.map((a) => a.id));
    const orphans = await prisma.article.findMany({
        where: {
            category: CATEGORY,
            is_gold: false,
            story_id: null,
            id: { notIn: Array.from(batchIds) },
            published_at: { lt: window.start }
        },
        take: MAX_ORPHANS,
        orderBy: { published_at: 'desc' },
        select: { id: true, title: true, published_at: true }
    });
    // Lookup state for injector
    const lookupState = {
        articleIdByIndex: articles.map((a) => a.id),
        storyIdByIndex: stories.map((s) => s.id),
        orphanIdByIndex: orphans.map((o) => o.id)
    };
    // Payload
    const payload = {
        stories: stories.map((s, i) => ({ n: i, t: s.title })),
        orphans: orphans.map((o, i) => ({ n: i, t: o.title })),
        batch: articles.map((a, i) => ({ n: i, t: a.title }))
    };
    const windowStart = window.start.toISOString().slice(0, 16).replace('T', ' ');
    const windowEnd = window.end.toISOString().slice(0, 16).replace('T', ' ');
    const dir = __dirname;
    fs.writeFileSync(path.join(dir, 'lookup_state.json'), JSON.stringify(lookupState, null, 2));
    fs.writeFileSync(path.join(dir, 'llm_payload.json'), JSON.stringify(payload, null, 2));
    const prompt = buildPrompt(payload, CATEGORY, windowStart, windowEnd);
    fs.writeFileSync(path.join(dir, 'gemini_prompt.txt'), prompt, 'utf-8');
    console.log(`\n🚀 PAYLOAD READY`);
    console.log(`   Category : ${CATEGORY}`);
    console.log(`   Window   : ${windowStart} → ${windowEnd}`);
    console.log(`   Batch    : ${articles.length} articles`);
    console.log(`   Orphans  : ${orphans.length} from previous batches`);
    console.log(`   Stories  : ${stories.length} active clusters`);
    console.log(`\n👉 Copy gemini_prompt.txt → paste into Gemini → save response as resolved.json → npm run inject\n`);
    console.log(`💡 To switch category: CLUSTER_CATEGORY="Economy" npm run extract`);
}
main().catch(err => console.error(err)).finally(() => prisma.$disconnect());
