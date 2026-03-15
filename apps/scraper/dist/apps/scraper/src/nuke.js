"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const src_1 = require("../../../packages/db/src");
async function main() {
    const deletedArticles = await src_1.prisma.article.deleteMany({});
    const deletedStories = await src_1.prisma.story.deleteMany({});
    console.log(`💥 Cleared DB: ${deletedArticles.count} articles, ${deletedStories.count} stories deleted.`);
}
main()
    .catch((err) => {
    console.error(err);
    process.exitCode = 1;
})
    .finally(() => src_1.prisma.$disconnect());
