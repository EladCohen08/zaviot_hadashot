import 'dotenv/config';
import { prisma } from '../../../packages/db/src';

async function main() {
  const deletedArticles = await prisma.article.deleteMany({});
  const deletedStories = await prisma.story.deleteMany({});
  console.log(`💥 Cleared DB: ${deletedArticles.count} articles, ${deletedStories.count} stories deleted.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
