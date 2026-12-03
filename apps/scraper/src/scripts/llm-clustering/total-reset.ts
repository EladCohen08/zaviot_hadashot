import 'dotenv/config';
import * as path from 'path';
const dbPath = path.resolve(__dirname, '../../../../packages/db/src');
const { prisma } = require(dbPath);

async function main() {
  console.log("⏳ Starting total reset...");
  const deletedStories = await prisma.story.deleteMany({});
  const resetArticles = await prisma.article.updateMany({
    data: { story_id: null, is_gold: false }
  });

  console.log(`\n🔥 RESET COMPLETE:`);
  console.log(`- Deleted ${deletedStories.count} stories.`);
  console.log(`- Reset ${resetArticles.count} articles to 'orphan' status.`);
}

main().finally(() => prisma.$disconnect());
