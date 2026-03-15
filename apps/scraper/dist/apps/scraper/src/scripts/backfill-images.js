"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const src_1 = require("../../../../packages/db/src");
const extraction_1 = require("../lib/scrapers/extraction");
const BATCH_SIZE = 20;
async function main() {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    // Simple loop over recent articles that are missing a top_image_url.
    // This is offline and can be re-run; it only fills nulls.
    for (;;) {
        const articles = await src_1.prisma.article.findMany({
            where: {
                top_image_url: null,
                published_at: { gte: since },
            },
            orderBy: { published_at: 'desc' },
            take: BATCH_SIZE,
        });
        if (articles.length === 0)
            break;
        for (const art of articles) {
            try {
                const extracted = await (0, extraction_1.extractArticleText)(art.url);
                if (!extracted || !extracted.topImageUrl)
                    continue;
                await src_1.prisma.article.update({
                    where: { id: art.id },
                    data: {
                        top_image_url: extracted.topImageUrl,
                    },
                });
                console.log(`[backfill-images] Updated image for ${art.id}`);
            }
            catch (err) {
                console.warn('[backfill-images] Failed for', art.url, err);
            }
        }
    }
    console.log('[backfill-images] Done');
}
main()
    .catch((err) => {
    console.error('[backfill-images] Fatal error:', err);
    process.exitCode = 1;
})
    .finally(() => src_1.prisma.$disconnect());
