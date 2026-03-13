import 'dotenv/config';
import { prisma } from '../../../../packages/db/src';

async function main() {
  const total = await prisma.article.count();
  const sources = await prisma.article.groupBy({
    by: ['source_id'],
    _count: { source_id: true },
    orderBy: { _count: { source_id: 'desc' } }
  });

  console.log(`\n📊 Total Articles: ${total}`);
  console.log(`\n🏢 Source Distribution:`);
  sources.forEach(s => console.log(` - ${s.source_id}: ${s._count.source_id}`));
}

main().finally(() => prisma.$disconnect());
