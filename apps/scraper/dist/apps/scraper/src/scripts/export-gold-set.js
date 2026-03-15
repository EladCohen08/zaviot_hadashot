"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const src_1 = require("../../../../packages/db/src");
/**
 * Export recent articles for ML Gold Set (e.g. 100 latest by published_at).
 */
async function main() {
    const articles = await src_1.prisma.article.findMany({
        take: 100,
        orderBy: { published_at: 'desc' },
        select: { id: true, title: true },
    });
    console.log(JSON.stringify(articles, null, 2));
}
main().finally(() => src_1.prisma.$disconnect());
