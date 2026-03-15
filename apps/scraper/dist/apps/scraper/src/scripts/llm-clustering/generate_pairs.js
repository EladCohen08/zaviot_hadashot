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
function shuffle(array) {
    for (let i = array.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
}
function getDistributedPairs(articles, maxPairs) {
    const allPairs = [];
    for (let i = 0; i < articles.length; i++) {
        for (let j = i + 1; j < articles.length; j++) {
            allPairs.push([articles[i], articles[j]]);
        }
    }
    if (allPairs.length <= maxPairs)
        return allPairs;
    const usage = new Map();
    articles.forEach(a => usage.set(a.id, 0));
    let pool = [...allPairs];
    const selected = [];
    for (let i = 0; i < maxPairs; i++) {
        pool.sort((p1, p2) => {
            const score1 = usage.get(p1[0].id) + usage.get(p1[1].id);
            const score2 = usage.get(p2[0].id) + usage.get(p2[1].id);
            if (score1 === score2)
                return Math.random() - 0.5;
            return score1 - score2;
        });
        const chosen = pool.shift();
        if (!chosen)
            break;
        selected.push(chosen);
        usage.set(chosen[0].id, usage.get(chosen[0].id) + 1);
        usage.set(chosen[1].id, usage.get(chosen[1].id) + 1);
    }
    return selected;
}
async function main() {
    console.log("⏳ Fetching Gold articles from DB...");
    const articles = await prisma.article.findMany({
        where: { is_gold: true },
        select: { id: true, title: true, category: true, story_id: true }
    });
    const stories = new Map();
    const byCategory = new Map();
    const allArticles = [];
    for (const a of articles) {
        allArticles.push(a);
        if (!byCategory.has(a.category))
            byCategory.set(a.category, []);
        byCategory.get(a.category).push(a);
        if (a.story_id) {
            if (!stories.has(a.story_id))
                stories.set(a.story_id, []);
            stories.get(a.story_id).push(a);
        }
    }
    const seenPairs = new Set();
    const getPairKey = (id1, id2) => [id1, id2].sort().join('_');
    // 1. GENERATE POSITIVES (Label 1)
    let positivePairs = [];
    for (const [storyId, storyArticles] of stories.entries()) {
        const pairs = getDistributedPairs(storyArticles, 15);
        for (const p of pairs) {
            const key = getPairKey(p[0].id, p[1].id);
            seenPairs.add(key);
            positivePairs.push({ text_a: p[0].title, text_b: p[1].title, label: 1 });
        }
    }
    const numPos = positivePairs.length;
    // 2. GENERATE HARD NEGATIVES (Label 0)
    const targetHard = numPos * 2;
    const hardNegatives = [];
    const categoriesWithMultiple = Array.from(byCategory.keys()).filter(c => byCategory.get(c).length > 1);
    let safety = 0;
    while (hardNegatives.length < targetHard && safety < targetHard * 50) {
        safety++;
        const cat = categoriesWithMultiple[Math.floor(Math.random() * categoriesWithMultiple.length)];
        const pool = byCategory.get(cat);
        const a = pool[Math.floor(Math.random() * pool.length)];
        const b = pool[Math.floor(Math.random() * pool.length)];
        if (a.id !== b.id && (a.story_id !== b.story_id || (!a.story_id && !b.story_id))) {
            const key = getPairKey(a.id, b.id);
            if (!seenPairs.has(key)) {
                seenPairs.add(key);
                hardNegatives.push({ text_a: a.title, text_b: b.title, label: 0 });
            }
        }
    }
    // 3. GENERATE EASY NEGATIVES (Label 0)
    const targetEasy = numPos * 1;
    const easyNegatives = [];
    safety = 0;
    while (easyNegatives.length < targetEasy && safety < targetEasy * 50) {
        safety++;
        const a = allArticles[Math.floor(Math.random() * allArticles.length)];
        const b = allArticles[Math.floor(Math.random() * allArticles.length)];
        if (a.category !== b.category) {
            const key = getPairKey(a.id, b.id);
            if (!seenPairs.has(key)) {
                seenPairs.add(key);
                easyNegatives.push({ text_a: a.title, text_b: b.title, label: 0 });
            }
        }
    }
    let dataset = [...positivePairs, ...hardNegatives, ...easyNegatives];
    shuffle(dataset);
    const outPath = path.join(__dirname, 'training_pairs.json');
    fs.writeFileSync(outPath, JSON.stringify(dataset, null, 2));
    console.log(`\n✅ Generated ${numPos} Positive Pairs (Capped at 15 per story).`);
    console.log(`✅ Generated ${hardNegatives.length} Hard Negatives (Same Category).`);
    console.log(`✅ Generated ${easyNegatives.length} Easy Negatives (Cross Category).`);
    console.log(`💾 Saved ${dataset.length} total pairs to ${outPath}\n`);
    console.log("👀 EYEBALL TEST: 10 Random Pairs (Sanity Check)\n");
    for (let i = 0; i < Math.min(10, dataset.length); i++) {
        const p = dataset[i];
        const emoji = p.label === 1 ? "🟢 [MATCH]" : "🔴 [DIFF ]";
        console.log(`${emoji} A: ${p.text_a}`);
        console.log(`           B: ${p.text_b}\n`);
    }
}
main().catch(err => console.error(err)).finally(() => prisma.$disconnect());
