import { prisma } from '../../../../packages/db/src';

async function main() {
  const spamIds = [
    'source-vietnamvn', 'source-mix-vale', 'source-sortir--paris',
    'source-konrad-wolfenstein', 'source-euromix', 'source-the-portugal-news',
    'source-iustitiabg', 'source-indeksonline', 'source-kyiv1',
    'source-aeroflap', 'source-britishtheatrecom', 'source-globenewswire',
    'source-yogonet', 'source-world-council-of-churches', 'source-pressreader'
  ];

  const res = await prisma.article.deleteMany({
    where: { source_id: { in: spamIds } }
  });
  
  console.log(`\n🧹 BOOM: Deleted ${res.count} spam articles from the database!`);
}

main().finally(() => prisma.$disconnect());
