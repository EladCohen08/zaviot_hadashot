import fetch from 'node-fetch';
import * as cheerio from 'cheerio';
import { logger } from '../logger';
import { filterAllowedUrls } from './url-rules';

export async function fetchFromSitemap(xmlUrl: string): Promise<string[]> {
  try {
    const res = await fetch(xmlUrl);
    if (!res.ok) {
      logger.warn({ xmlUrl, status: res.status }, 'Failed to fetch sitemap');
      return [];
    }

    const xml = await res.text();

    // Very simple sitemap parsing: extract all <loc>...</loc> values
    const urls: string[] = [];
    const locRegex = /<loc>(.*?)<\/loc>/g;
    let match: RegExpExecArray | null;

    while ((match = locRegex.exec(xml)) !== null) {
      const url = match[1].trim();
      if (url) {
        urls.push(url);
      }
    }

    const unique = Array.from(new Set(urls));
    const allowed = filterAllowedUrls(unique);
    logger.info(
      { xmlUrl, discovered: unique.length, afterHeuristic: allowed.length },
      'Discovered URLs from sitemap',
    );
    return allowed;
  } catch (err) {
    logger.error({ err, xmlUrl }, 'Error while processing sitemap');
    return [];
  }
}

export async function fetchFromHomepage(
  htmlUrl: string,
  regexPattern: string
): Promise<string[]> {
  try {
    const res = await fetch(htmlUrl);
    if (!res.ok) {
      logger.warn({ htmlUrl, status: res.status }, 'Failed to fetch homepage');
      return [];
    }

    const html = await res.text();
    const $ = cheerio.load(html);

    const pattern = new RegExp(regexPattern);
    const urls = new Set<string>();

    $('a[href]').each((_, el) => {
      const href = $(el).attr('href');
      if (!href) return;

      const absoluteUrl = new URL(href, htmlUrl).href;
      if (pattern.test(absoluteUrl)) {
        urls.add(absoluteUrl);
      }
    });

    const absoluteUrls = Array.from(urls);
    const allowed = filterAllowedUrls(absoluteUrls);
    logger.info(
      { htmlUrl, discovered: absoluteUrls.length, afterHeuristic: allowed.length },
      'Discovered URLs from homepage',
    );
    return allowed;
  } catch (err) {
    logger.error({ err, htmlUrl }, 'Error while processing homepage');
    return [];
  }
}
