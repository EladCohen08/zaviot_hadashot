import 'dotenv/config';
import { prisma } from '../../../packages/db/src';
import { logger } from './lib/logger';
import {
  runFetchOnly,
  runEmbedOnly,
  runClusterOnly,
  runResetClusters,
  runAll,
} from './lib/pipeline';
import { runLabelingPhase } from './lib/labeling';

const STAGE = process.env.SCRAPER_STAGE || process.argv[2] || 'all';

async function main() {
  try {
    if (STAGE === 'fetch') {
      logger.info('Running pipeline: fetch only');
      await runFetchOnly();
    } else if (STAGE === 'embed') {
      logger.info('Running pipeline: embed only');
      await runEmbedOnly();
    } else if (STAGE === 'cluster') {
      logger.info('Running pipeline: cluster only');
      await runClusterOnly();
    } else if (STAGE === 'reset-clusters') {
      logger.info('Running pipeline: reset clusters only');
      await runResetClusters();
    } else if (STAGE === 'label') {
      logger.info('Running Labeling phase (title_a / title_b only — no timestamps passed to AI)');
      await runLabelingPhase();
    } else if (STAGE === 'all') {
      logger.info('Running full pipeline: fetch → embed → reset clusters → cluster');
      await runAll();
    } else {
      logger.warn({ stage: STAGE }, 'Unknown SCRAPER_STAGE; use fetch | embed | cluster | reset-clusters | label | all');
    }
    logger.info('Scraper finished');
  } catch (err) {
    logger.error({ err }, 'Fatal error in main');
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
    process.exit(process.exitCode ?? 0);
  }
}

main();
