import 'dotenv/config';
import path from 'path';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function main(): Promise<void> {
  const { prisma } = await import('../../../../packages/db/src');
  const res: Array<{ id: string; title: string; category: string | null }> =
    await prisma.article.findMany({
      take: 300,
      orderBy: { published_at: 'desc' },
      select: { id: true, title: true, category: true },
    });
  console.log(JSON.stringify(res, null, 2));
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
