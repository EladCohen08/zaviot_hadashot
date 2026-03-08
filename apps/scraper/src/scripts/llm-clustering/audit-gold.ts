import 'dotenv/config';
import * as path from 'path';
const dbPath = path.resolve(__dirname, '../../../../../packages/db/src');
const { prisma } = require(dbPath);

async function main() {
  const stories = await prisma.story.findMany({
    include: {
      articles: {
        select: { title: true, is_gold: true }
      }
    },
    orderBy: { updatedAt: 'desc' }
  });

  console.log("\n🕵️  GOLD SET AUDIT REPORT\n");
  console.log("===============================================================");

  for (const story of stories) {
    if (story.articles.length === 0) continue;

    console.log(`\n📂 STORY: ${story.title}`);
    console.log(`   ID: ${story.id}`);
    
    for (const article of story.articles) {
      const goldTag = article.is_gold ? " [GOLD]" : "";
      console.log(`   - ${article.title}${goldTag}`);
    }
    console.log("---------------------------------------------------------------");
  }

  const totalGold = await prisma.article.count({ where: { is_gold: true } });
  console.log(`\n✅ Total Gold Articles: ${totalGold}`);
  console.log(`✅ Total Stories: ${stories.length}\n`);
}

main().catch(err => console.error(err)).finally(() => prisma.$disconnect());
