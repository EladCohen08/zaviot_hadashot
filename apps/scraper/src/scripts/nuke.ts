import 'dotenv/config';
import * as path from 'path';
const dbPath = path.resolve(__dirname, '../../../../packages/db/src');
const { prisma } = require(dbPath);

async function main() {
  console.log("🧨 Initializing Nuke Sequence...");
  
  // 1. Delete all stories
  const deletedStories = await prisma.story.deleteMany({});
  
  // 2. Reset all articles (orphaning them and removing gold status)
  const resetArticles = await prisma.article.updateMany({
    data: { story_id: null, is_gold: false }
  });

  console.log(`\n💥 BOOM:`);
  console.log(`- ${deletedStories.count} Stories vaporized.`);
  console.log(`- ${resetArticles.count} Articles returned to the pool.`);
}

main().finally(() => prisma.$disconnect());
