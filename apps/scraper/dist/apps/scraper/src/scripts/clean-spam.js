"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const src_1 = require("../../../../packages/db/src");
async function main() {
    const spamIds = [
        'source-vietnamvn', 'source-mix-vale', 'source-sortir--paris',
        'source-konrad-wolfenstein', 'source-euromix', 'source-the-portugal-news',
        'source-iustitiabg', 'source-indeksonline', 'source-kyiv1',
        'source-aeroflap', 'source-britishtheatrecom', 'source-globenewswire',
        'source-yogonet', 'source-world-council-of-churches', 'source-pressreader'
    ];
    const res = await src_1.prisma.article.deleteMany({
        where: { source_id: { in: spamIds } }
    });
    console.log(`\n🧹 BOOM: Deleted ${res.count} spam articles from the database!`);
}
main().finally(() => src_1.prisma.$disconnect());
