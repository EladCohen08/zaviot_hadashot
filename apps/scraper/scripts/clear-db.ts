import 'dotenv/config';
import { prisma } from '../../../packages/db/src';

/**
 * Nuke script: deletes all records from Article and Story tables.
 * Run with: npm run db:nuke (from repo root)
 */
async function main() {
  const deletedArticles = await prisma.article.deleteMany({});
  const deletedStories = await prisma.story.deleteMany({});
  console.log(
    `Cleared DB: ${deletedArticles.count} articles, ${deletedStories.count} stories deleted.`
  );
}

main()
  .then(() => prisma.$disconnect())
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
