import 'dotenv/config';
import { prisma, Prisma } from '../../../../packages/db/src';

/**
 * Sanity check: print DB article/story counts and top 5 largest stories.
 */
async function main() {
  const totalArticles = await prisma.article.count();
  const articlesWithoutEmbedding = await prisma.article.count({
    where: { embedding: { equals: Prisma.DbNull } },
  });
  const totalStories = await prisma.story.count();

  const storiesWithCounts = await prisma.story.findMany({
    include: { _count: { select: { articles: true } } },
  });
  const top5 = storiesWithCounts
    .sort((a, b) => b._count.articles - a._count.articles)
    .slice(0, 5);

  console.log('── DB Stats ──');
  console.log(`Total articles: ${totalArticles}`);
  console.log(`Articles without embeddings: ${articlesWithoutEmbedding}`);
  console.log(`Total stories (clusters): ${totalStories}`);
  console.log('\nTop 5 largest stories:');
  top5.forEach((s, i) => {
    console.log(`  ${i + 1}. [${s._count.articles} articles] ${s.title}`);
  });
}

main()
  .then(() => prisma.$disconnect())
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
