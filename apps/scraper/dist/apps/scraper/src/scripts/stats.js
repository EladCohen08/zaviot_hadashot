"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const src_1 = require("../../../../packages/db/src");
async function main() {
    const total = await src_1.prisma.article.count();
    const sources = await src_1.prisma.article.groupBy({
        by: ['source_id'],
        _count: { source_id: true },
        orderBy: { _count: { source_id: 'desc' } }
    });
    console.log(`\n📊 Total Articles: ${total}`);
    console.log(`\n🏢 Source Distribution:`);
    sources.forEach(s => console.log(` - ${s.source_id}: ${s._count.source_id}`));
}
main().finally(() => src_1.prisma.$disconnect());
