import 'dotenv/config';
import { prisma } from '../../../../packages/db/src';
import { logger } from '../lib/logger';

async function main() {
  try {
    const deleted = await prisma.article.deleteMany({});
    logger.info({ count: deleted.count }, 'Deleted articles from database');
  } catch (err) {
    logger.error({ err }, 'Failed to clean articles');
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  logger.error({ err }, 'Fatal error in clean script');
  process.exitCode = 1;
});
