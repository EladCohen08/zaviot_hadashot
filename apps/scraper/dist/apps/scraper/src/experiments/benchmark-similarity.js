"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * Cosine similarity distribution analysis.
 * Helps determine the correct clustering threshold.
 * Usage: npm run test:similarity -- [--count N]
 */
require("dotenv/config");
const src_1 = require("../../../../packages/db/src");
const matcher_1 = require("../lib/ai/matcher");
const embeddings_1 = require("../lib/ai/embeddings");
const EXPERIMENT_VERSION = 'v2_maxlen256_batch256_fork';
function parseCount() {
    const idx = process.argv.indexOf('--count');
    if (idx >= 0 && process.argv[idx + 1]) {
        const n = parseInt(process.argv[idx + 1], 10);
        return isNaN(n) ? 50 : Math.max(1, n);
    }
    return 50;
}
async function main() {
    const count = parseCount();
    console.log('\n── Similarity Benchmark ──');
    console.log('Experiment: similarity distribution');
    console.log('Version:', EXPERIMENT_VERSION);
    console.log('Articles:', count);
    console.log('');
    const articles = await src_1.prisma.article.findMany({
        take: count * 2,
        orderBy: { published_at: 'desc' },
        select: { id: true, title: true, embedding: true },
    });
    if (articles.length === 0) {
        console.log('No articles in database. Run the scraper first.');
        await src_1.prisma.$disconnect();
        process.exitCode = 1;
        return;
    }
    const withEmbedding = articles.filter((a) => a.embedding && Array.isArray(a.embedding));
    const withoutEmbedding = articles.filter((a) => !a.embedding || !Array.isArray(a.embedding));
    let embeddings;
    const titles = [];
    if (withEmbedding.length >= count) {
        const selected = withEmbedding.slice(0, count);
        embeddings = selected.map((a) => new Float32Array(a.embedding));
        selected.forEach((a) => titles.push(a.title));
    }
    else {
        const toProcess = articles.slice(0, count);
        await (0, embeddings_1.preloadModel)();
        const batchInput = toProcess.map((a) => ({
            title: a.title,
            content: '',
        }));
        const rawEmbs = await (0, embeddings_1.embedArticleBatch)(batchInput);
        embeddings = rawEmbs.map((arr) => new Float32Array(arr));
        toProcess.forEach((a) => titles.push(a.title));
    }
    if (withoutEmbedding.length > 0 && withEmbedding.length < count) {
        console.log(`Note: ${withoutEmbedding.length} articles had no embedding; generated in-memory (not persisted)`);
    }
    const n = embeddings.length;
    const pairs = [];
    for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
            const score = (0, matcher_1.cosineSimilarityTyped)(embeddings[i], embeddings[j]);
            pairs.push({
                i,
                j,
                score,
                titleA: titles[i],
                titleB: titles[j],
            });
        }
    }
    const sorted = [...pairs].sort((a, b) => b.score - a.score);
    const sum = pairs.reduce((acc, p) => acc + p.score, 0);
    const avg = pairs.length > 0 ? sum / pairs.length : 0;
    const buckets = {
        '0.95-1.00': 0,
        '0.90-0.95': 0,
        '0.85-0.90': 0,
        '0.80-0.85': 0,
        '0.75-0.80': 0,
    };
    for (const p of pairs) {
        if (p.score >= 0.95)
            buckets['0.95-1.00']++;
        else if (p.score >= 0.9)
            buckets['0.90-0.95']++;
        else if (p.score >= 0.85)
            buckets['0.85-0.90']++;
        else if (p.score >= 0.8)
            buckets['0.80-0.85']++;
        else if (p.score >= 0.75)
            buckets['0.75-0.80']++;
    }
    console.log('Top 10 highest similarities:');
    for (let k = 0; k < Math.min(10, sorted.length); k++) {
        const p = sorted[k];
        console.log(`  ${(p.score * 100).toFixed(2)}% | "${p.titleA.slice(0, 40)}..." vs "${p.titleB.slice(0, 40)}..."`);
    }
    console.log('');
    console.log('Average similarity:', (avg * 100).toFixed(2) + '%');
    console.log('');
    console.log('Histogram:');
    for (const [range, cnt] of Object.entries(buckets)) {
        console.log(`  ${range}: ${cnt}`);
    }
    console.log('');
    console.log('Articles tested:', n);
    console.log('Pairs computed:', pairs.length);
    await src_1.prisma.$disconnect();
}
main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
});
