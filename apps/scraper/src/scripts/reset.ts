import 'dotenv/config';
import { prisma } from '../../../../packages/db/src';

async function main() {
  console.log("🧹 Resetting all articles back to 'PENDING'...");

  const result = await prisma.article.updateMany({
    where: {
      category: { not: 'PENDING' },
    },
    data: {
      category: 'PENDING',
    },
  });

  console.log(`✅ Reset complete! ${result.count} articles wiped clean and moved back to PENDING.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
