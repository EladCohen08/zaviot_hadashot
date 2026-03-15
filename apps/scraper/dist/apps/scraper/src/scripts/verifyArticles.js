"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const src_1 = require("../../../../packages/db/src");
async function main() {
    try {
        const articles = await src_1.prisma.article.findMany({
            orderBy: { published_at: 'desc' },
            take: 20,
            include: {
                source: { select: { name: true } },
                story: { select: { title: true } }
            }
        });
        if (articles.length === 0) {
            console.log('No articles found.');
            return;
        }
        console.log('Latest scraped articles:');
        for (const article of articles) {
            const sourceName = article.source?.name ?? 'Unknown source';
            if (article.story_id && article.story) {
                const score = article.story_similarity_score ?? 0;
                console.log(`- [CLUSTERED] [${sourceName}] ${article.title} -> Story: "${article.story.title}" (Score: ${score.toFixed(2)})`);
                console.log(`  ${article.url}`);
            }
            else {
                console.log(`- [${sourceName}] ${article.title} -> ${article.url}`);
            }
        }
    }
    finally {
        await src_1.prisma.$disconnect();
    }
}
main().catch((err) => {
    console.error('Error verifying articles:', err);
    process.exitCode = 1;
});
