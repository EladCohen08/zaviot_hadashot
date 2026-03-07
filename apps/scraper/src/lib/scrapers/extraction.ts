import fetch from 'node-fetch';
import * as cheerio from 'cheerio';
import { JSDOM } from 'jsdom';
import { Readability } from '@mozilla/readability';
import { logger } from '../logger';
import type { ExtractedArticle } from '../../types';

// Utility / legal / boilerplate titles we never want to save as articles
const TITLE_BLACKLIST_SUBSTRINGS = [
  'contact us',
  'contact',
  'privacy policy',
  'terms of use',
  'terms & conditions',
  'cookies policy',
  'about us',
  'help',
  'faq',
  // Hebrew variants
  'תנאי שימוש',
  'מדיניות פרטיות',
  'צור קשר',
  'אודות',
  'עזרה'
];

const MIN_CONTENT_LENGTH = 400;

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  Accept:
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
};

/** Israel Hayom: Readability often picks share/alt text. Try article-specific selectors first. */
function extractIsraelHayom(html: string, url: string): ExtractedArticle | null {
  const $ = cheerio.load(html);
  const selectors = [
    '.article-body',
    '.article-body-text',
    '[class*="article-body"]',
    '[class*="articleBody"]',
    'article .text-content',
    '.text-content',
    'article [class*="content"]',
    '.post-content',
    'article',
  ];
  for (const sel of selectors) {
    const el = $(sel).first();
    const text = el.text().trim().replace(/\s+/g, ' ');
    if (text.length >= MIN_CONTENT_LENGTH) {
      const rawTitle =
        $('h1').first().text().trim() ||
        $('meta[property="og:title"]').attr('content')?.trim() ||
        $('title').text().trim() ||
        url;
      return { title: rawTitle, contentPlain: text };
    }
  }
  return null;
}

/**
 * Extract title and plain text from already-fetched HTML (e.g. from Crawlee).
 * Uses Readability and applies the same title blacklist and min length filters.
 * Israel Hayom: tries article-specific selectors first to avoid share-button text.
 */
export function extractArticleFromHtml(html: string, url: string): ExtractedArticle | null {
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    if (hostname.includes('israelhayom')) {
      const custom = extractIsraelHayom(html, url);
      if (custom) {
        const titleLower = custom.title.toLowerCase();
        if (
          TITLE_BLACKLIST_SUBSTRINGS.some((b) => titleLower.includes(b))
        ) {
          return null;
        }
        return custom;
      }
    }

    const dom = new JSDOM(html, { url });
    const reader = new Readability(dom.window.document);
    const article = reader.parse();

    if (!article) {
      logger.warn({ url }, 'Readability could not parse article');
      return null;
    }

    const rawTitle = article.title?.trim() || dom.window.document.title || url;
    const titleLower = rawTitle.toLowerCase();
    const textContent = article.textContent?.trim() ?? '';

    if (
      TITLE_BLACKLIST_SUBSTRINGS.some((blacklisted) => titleLower.includes(blacklisted))
    ) {
      logger.info({ url, title: rawTitle }, 'Skipping article due to blacklisted title');
      return null;
    }

    if (!textContent || textContent.length < MIN_CONTENT_LENGTH) {
      logger.info(
        { url, length: textContent.length },
        'Skipping article because content is below minimum length'
      );
      return null;
    }

    return { title: rawTitle, contentPlain: textContent };
  } catch (err) {
    logger.error({ err, url }, 'Error while extracting article from HTML');
    return null;
  }
}

export async function extractArticleText(url: string): Promise<ExtractedArticle | null> {
  try {
    const res = await fetch(url, {
      headers: BROWSER_HEADERS,
      redirect: 'follow',
    });
    if (!res.ok) {
      logger.warn({ url, status: res.status }, 'Failed to fetch article HTML');
      return null;
    }
    const html = await res.text();
    const out = extractArticleFromHtml(html, url);
    if (out && (res as { url?: string }).url) {
      out.finalUrl = (res as { url: string }).url;
    }
    return out;
  } catch (err) {
    logger.error({ err, url }, 'Error while extracting article text');
    return null;
  }
}
