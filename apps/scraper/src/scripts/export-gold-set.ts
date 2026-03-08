import 'dotenv/config';
import { prisma } from '../../../../packages/db/src';

/**
 * Export recent articles for ML Gold Set (e.g. 100 latest by published_at).
 */
async function main() {
  const articles = await prisma.article.findMany({
    take: 100,
    orderBy: { published_at: 'desc' },
    select: { id: true, title: true },
  });
  console.log(JSON.stringify(articles, null, 2));
}

main().finally(() => prisma.$disconnect());
