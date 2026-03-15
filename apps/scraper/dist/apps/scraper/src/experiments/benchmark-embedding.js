"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * Embedding speed benchmark.
 * Usage: npm run test:embedding -- [--count N]
 */
require("dotenv/config");
const src_1 = require("../../../../packages/db/src");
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
function formatMemory() {
    const used = process.memoryUsage();
    const mb = (bytes) => (bytes / 1024 / 1024).toFixed(2) + ' MB';
    return `RSS: ${mb(used.rss)}, Heap: ${mb(used.heapUsed)}`;
}
async function main() {
    const count = parseCount();
    console.log('\n── Embedding Benchmark ──');
    console.log('Experiment: embedding benchmark');
    console.log('Version:', EXPERIMENT_VERSION);
    console.log('Articles:', count);
    console.log('');
    const memBefore = formatMemory();
    console.log('Memory before:', memBefore);
    const articles = await src_1.prisma.article.findMany({
        take: count,
        orderBy: { published_at: 'desc' },
        select: { id: true, title: true },
    });
    if (articles.length === 0) {
        console.log('No articles in database. Run the scraper first.');
        await src_1.prisma.$disconnect();
        process.exitCode = 1;
        return;
    }
    if (articles.length < count) {
        console.log(`Note: Only ${articles.length} articles available (requested ${count})`);
    }
    const workerCount = parseInt(process.env.EMBEDDING_WORKERS || '1', 10);
    if (workerCount <= 1) {
        await (0, embeddings_1.preloadModel)();
    }
    const batchInput = articles.map((a) => ({
        title: a.title,
        content: '',
    }));
    const start = performance.now();
    await (0, embeddings_1.embedArticleBatch)(batchInput);
    const totalMs = performance.now() - start;
    const memAfter = formatMemory();
    console.log('Memory after:', memAfter);
    console.log('');
    console.log('Total time:', (totalMs / 1000).toFixed(2) + 's');
    console.log('Per article:', (totalMs / articles.length / 1000).toFixed(2) + 's');
    console.log('');
    console.log('Articles tested:', articles.length);
    console.log('Per article latency:', (totalMs / articles.length / 1000).toFixed(2) + 's');
    await src_1.prisma.$disconnect();
}
main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
});
