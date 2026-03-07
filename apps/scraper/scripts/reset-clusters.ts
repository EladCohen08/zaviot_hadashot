import 'dotenv/config';
import { prisma } from '../../../packages/db/src';

/**
 * Soft Reset: Clears all clustering math without losing scraped articles.
 * - Sets story_id = null and story_similarity_score = null for ALL Article records.
 * - Deletes all records in the Story table.
 * Run with: npm run db:reset-clusters (from repo root)
 */
async function main() {
  const updated = await prisma.article.updateMany({
    data: {
      story_id: null,
      story_similarity_score: null,
    },
  });

  const deleted = await prisma.story.deleteMany({});

  console.log(
    `Successfully cleared all clusters. Articles preserved for re-clustering.`
  );
  console.log(`  - ${updated.count} articles reset (story_id, story_similarity_score cleared)`);
  console.log(`  - ${deleted.count} stories deleted`);
}

main()
  .then(() => prisma.$disconnect())
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
