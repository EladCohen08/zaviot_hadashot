import 'dotenv/config';
import { prisma } from '../../../packages/db/src';
import { logger } from './lib/logger';
import { runLiveCollect } from './live-collect';
import {
  runFetchOnly,
  runEmbedOnly,
  runClusterOnly,
  runSummarizeOnly,
  runResetClusters,
  runResetRecentClusters,
  runCleanEdgeCache,
  runAll,
} from './lib/pipeline';

const STAGE = process.env.SCRAPER_STAGE || process.argv[2] || 'all';

async function main() {
  try {
    if (STAGE === 'fetch') {
      logger.info('Running pipeline: fetch only (TOPIC_FEEDS RSS)');
      await runFetchOnly();
    } else if (STAGE === 'embed') {
      logger.info('Running pipeline: embed only');
      await runEmbedOnly();
    } else if (STAGE === 'cluster') {
      logger.info('Running pipeline: cluster only');
      await runClusterOnly();
    } else if (STAGE === 'summarize') {
      logger.info('Running pipeline: summarize only');
      await runSummarizeOnly();
    } else if (STAGE === 'reset-clusters') {
      logger.info('Running pipeline: reset clusters only');
      await runResetClusters();
    } else if (STAGE === 'reset-recent-clusters') {
      logger.info('Running pipeline: reset recent clusters (last 48h) only');
      await runResetRecentClusters();
    } else if (STAGE === 'clear-cache') {
      const deleted = await prisma.articleEdge.deleteMany({});
      console.log(`[cache] Cleared ${deleted.count} cached edges`);
    } else if (STAGE === 'all') {
      logger.info('Running full pipeline: fetch → embed → reset clusters → cluster');
      await runAll();
    } else if (STAGE === 'watch') {
      logger.info('Starting watch loop: live-collect → embed → cluster (adaptive interval)');
      const MIN_INTERVAL_MS = 3 * 60 * 1000;   // 3 min (breaking news)
      const MAX_INTERVAL_MS = 30 * 60 * 1000;  // 30 min (quiet period)
      const DEFAULT_INTERVAL_MS = 10 * 60 * 1000; // 10 min (normal)
      let iteration = 0;
      while (true) {
        iteration++;
        const loopStart = Date.now();
        console.log(`\n[watch] ── Iteration ${iteration} starting at ${new Date().toISOString()} ──`);
        try {
          await runCleanEdgeCache();
          const inserted = await runLiveCollect();
          console.log(`[watch] Collected ${inserted} new articles`);
          await runEmbedOnly();
          await runClusterOnly();
          await runSummarizeOnly();

          let waitMs: number;
          if (inserted > 50) {
            waitMs = MIN_INTERVAL_MS;
            console.log(`[watch] High activity (${inserted} new articles) — next in 3 min`);
          } else if (inserted < 5) {
            waitMs = MAX_INTERVAL_MS;
            console.log(`[watch] Low activity (${inserted} new articles) — next in 30 min`);
          } else {
            waitMs = DEFAULT_INTERVAL_MS;
          }
          const elapsed = Date.now() - loopStart;
          const actualWait = Math.max(0, waitMs - elapsed);
          console.log(`[watch] Iteration ${iteration} done in ${(elapsed / 1000).toFixed(1)}s. Next in ${(actualWait / 1000).toFixed(0)}s`);
          await new Promise((r) => setTimeout(r, actualWait));
        } catch (err) {
          logger.error({ err }, '[watch] Iteration failed, continuing');
          const elapsed = Date.now() - loopStart;
          const waitMs = Math.max(0, DEFAULT_INTERVAL_MS - elapsed);
          await new Promise((r) => setTimeout(r, waitMs));
        }
      }
    } else {
      logger.warn({ stage: STAGE }, 'Unknown SCRAPER_STAGE; use fetch | embed | cluster | summarize | reset-clusters | reset-recent-clusters | clear-cache | all | watch');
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
