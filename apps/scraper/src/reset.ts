import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.log("🧹 Resetting all articles back to 'PENDING'...");
  
  const result = await prisma.article.updateMany({
    where: { 
      topic: { not: 'PENDING' } 
    },
    data: { 
      topic: 'PENDING' 
    }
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
