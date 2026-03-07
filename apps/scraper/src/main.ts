import 'dotenv/config';
import { CheerioCrawler } from 'crawlee';
import { prisma, DiscoveryMethod } from '../../../packages/db/src';
import { logger } from './lib/logger';
import { fetchFromSitemap, fetchFromHomepage } from './lib/scrapers/discovery';
import { shouldProcessArticle } from './lib/scrapers/bouncer';
import { extractArticleFromHtml } from './lib/scrapers/extraction';

const MAX_ARTICLES_PER_SOURCE = 10;

async function discoverUrlsForSource(sourceId: string) {
  const source = await prisma.source.findUnique({ where: { id: sourceId } });
  if (!source) {
    logger.warn({ sourceId }, 'Source not found');
    return [];
  }

  let urls: string[] = [];

  if (source.discovery_method === DiscoveryMethod.SITEMAP) {
    urls = await fetchFromSitemap(source.discovery_url);
  } else if (source.discovery_method === DiscoveryMethod.CRAWL) {
    urls = await fetchFromHomepage(source.discovery_url, source.article_url_pattern);
  } else {
    logger.warn({ sourceId, method: source.discovery_method }, 'Unsupported discovery method');
    return [];
  }

  try {
    const pattern = new RegExp(source.article_url_pattern);
    return urls.filter((url) => pattern.test(url));
  } catch (err) {
    logger.error(
      { err, sourceId: source.id, pattern: source.article_url_pattern },
      'Invalid article_url_pattern; returning unfiltered URLs'
    );
    return urls;
  }
}

async function main() {
  logger.info('Starting Crawlee scraper orchestrator');

  const sources = await prisma.source.findMany();
  if (sources.length === 0) {
    logger.warn('No sources configured. Run the seed script first.');
    return;
  }

  // Build list of (url, sourceId), cap per source, dedupe by URL (first source wins)
  const urlToSource = new Map<string, string>();
  for (const source of sources) {
    const discovered = await discoverUrlsForSource(source.id);
    const existing = await prisma.article.findMany({
      where: { url: { in: discovered } },
      select: { url: true },
    });
    const existingSet = new Set(existing.map((a: { url: string }) => a.url));
    const newUrls = discovered.filter((url) => !existingSet.has(url)).slice(0, MAX_ARTICLES_PER_SOURCE);
    for (const url of newUrls) {
      if (!urlToSource.has(url)) urlToSource.set(url, source.id);
    }
  }

  const requests = Array.from(urlToSource.entries()).map(([url, sourceId]) => ({
    url,
    userData: { sourceId } as { sourceId: string },
  }));

  if (requests.length === 0) {
    logger.info('No new URLs to crawl');
    await prisma.$disconnect();
    return;
  }

  logger.info({ totalUrls: requests.length }, 'Seeding request queue');

  const crawler = new CheerioCrawler({
    maxConcurrency: 10,
    maxRequestRetries: 1,
    requestHandlerTimeoutSecs: 60,
    async requestHandler({ request, $ }) {
      const sourceId = (request.userData as { sourceId: string }).sourceId;
      const html = $.html();

      const bouncerResult = shouldProcessArticle(html);
      if (!bouncerResult.isValid) {
        logger.debug({ url: request.url }, 'Bouncer rejected (not article or too old)');
        return;
      }

      const extracted = extractArticleFromHtml(html, request.url);
      if (!extracted) return;

      await prisma.article.create({
        data: {
          url: request.url,
          title: extracted.title,
          content_plain: extracted.contentPlain,
          published_at: bouncerResult.publishedAt ?? null,
          source_id: sourceId,
        },
      });
      logger.info({ url: request.url, sourceId }, 'Saved article');
    },
    failedRequestHandler({ request }) {
      logger.warn({ url: request.url }, 'Request failed after retries');
    },
  });

  await crawler.run(requests);
  logger.info('Scraper orchestrator finished');
  await prisma.$disconnect();
}

main().catch((err) => {
  logger.error({ err }, 'Fatal error in main');
  process.exitCode = 1;
});
