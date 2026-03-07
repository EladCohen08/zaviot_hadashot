import 'dotenv/config';
import { runGraphClustering } from './lib/ai/graph-cluster';
import { prisma } from '../../../packages/db/src';
import { logger } from './lib/logger';

async function main() {
  try {
    await runGraphClustering();
  } catch (err) {
    logger.error({ err }, 'Fatal error in graph clustering');
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
    process.exit(process.exitCode ?? 0);
  }
}

main();
