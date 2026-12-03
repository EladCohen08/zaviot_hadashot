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

/** URL path/query patterns that usually indicate ads, trackers, or placeholders — not article images. */
const AD_OR_TRACKING_URL_PATTERNS = [
  /\/ad(s)?\//i,
  /\/banner/i,
  /doubleclick/i,
  /googlead(s)?/i,
  /googlesyndication/i,
  /facebook\.com\/tr/i,
  /\/pixel/i,
  /tracking/i,
  /analytics/i,
  /1x1/i,
  /placeholder/i,
  /pixel\.gif/i,
  /spacer/i,
  /clear\.gif/i,
  /blank\.gif/i,
  /\/icon[s]?\//i,
  /\/sprite/i,
  /\/button[s]?\//i,
  /\/logo[s]?\//i,
  /gravatar/i,
  /avatar/i,
  /favicon/i,
  /share.*\.(png|jpg|gif)/i,
  /widget/i,
];

/** Class/id substrings that suggest the image is not main article content (ad, logo, social, etc.). */
const AD_OR_DECORATIVE_CLASS_ID = [
  'ad-', 'ads-', 'banner', 'promo', 'sidebar', 'social', 'share-', 'logo', 'icon', 'button', 'sprite', 'tracking', 'widget', 'avatar', 'gravatar', 'comment', 'author-avatar',
];

function isLikelyAdOrNonContentImage(
  src: string,
  classAndId?: string
): boolean {
  if (!src || typeof src !== 'string') return true;
  const urlLower = src.toLowerCase().trim();
  if (!/^https?:\/\//.test(src) && !src.startsWith('//')) {
    // relative URL is ok, we'll resolve it
  }
  for (const re of AD_OR_TRACKING_URL_PATTERNS) {
    if (re.test(urlLower)) return true;
  }
  if (classAndId) {
    const combined = classAndId.toLowerCase();
    for (const sub of AD_OR_DECORATIVE_CLASS_ID) {
      if (combined.includes(sub)) return true;
    }
  }
  return false;
}

/**
 * Find the best candidate image inside HTML that looks like article content (not ad/tracker/logo).
 * Prefers the largest image (by width × height when available) from the main article body.
 * Resolves relative URLs with baseUrl.
 */
function findFirstContentImageInHtml(html: string, baseUrl: string): string | undefined {
  try {
    const $ = cheerio.load(html);
    const imgs = $('img').toArray();

    let bestUrl: string | undefined;
    let bestArea = 0;

    for (const el of imgs) {
      const src = $(el).attr('src')?.trim();
      if (!src) continue;
      const classAndId = [$(el).attr('class'), $(el).attr('id')].filter(Boolean).join(' ');
      if (isLikelyAdOrNonContentImage(src, classAndId)) continue;

      let absolute: string;
      try {
        absolute = new URL(src, baseUrl).href;
      } catch {
        continue;
      }
      if (!/^https?:\/\//.test(absolute)) continue;

      // Estimate size from attributes/styles if available; otherwise treat as small but valid.
      const widthAttr = $(el).attr('width') ?? $(el).attr('data-width') ?? undefined;
      const heightAttr = $(el).attr('height') ?? $(el).attr('data-height') ?? undefined;

      let area = 1;
      const parsedWidth = widthAttr ? parseInt(widthAttr, 10) : NaN;
      const parsedHeight = heightAttr ? parseInt(heightAttr, 10) : NaN;

      if (!Number.isNaN(parsedWidth) && !Number.isNaN(parsedHeight)) {
        area = parsedWidth * parsedHeight;
      } else {
        const style = $(el).attr('style') ?? '';
        const widthMatch = style.match(/width:\s*(\d+)px/i);
        const heightMatch = style.match(/height:\s*(\d+)px/i);
        if (widthMatch && heightMatch) {
          area = parseInt(widthMatch[1], 10) * parseInt(heightMatch[1], 10);
        }
      }

      if (!bestUrl || area > bestArea) {
        bestUrl = absolute;
        bestArea = area;
      }
    }

    return bestUrl;
  } catch {
    // ignore
  }
  return undefined;
}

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
      const ogImage =
        $('meta[property="og:image"]').attr('content')?.trim() ||
        $('meta[property="og:image:secure_url"]').attr('content')?.trim() ||
        $('meta[name="twitter:image"]').attr('content')?.trim() ||
        $('meta[name="twitter:image:src"]').attr('content')?.trim();
      let topImageUrl =
        ogImage && /^https?:\/\//.test(ogImage) ? ogImage : undefined;
      // Fallback: first content-like image inside the article body (skip ads/logos)
      if (!topImageUrl) {
        const bodyHtml = el.html();
        if (bodyHtml) topImageUrl = findFirstContentImageInHtml(bodyHtml, url);
      }
      return { title: rawTitle, contentPlain: text, topImageUrl };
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

    const doc = dom.window.document;
    const ogImage =
      doc.querySelector('meta[property="og:image"]')?.getAttribute('content')?.trim() ||
      doc.querySelector('meta[property="og:image:secure_url"]')?.getAttribute('content')?.trim() ||
      doc.querySelector('meta[name="twitter:image"]')?.getAttribute('content')?.trim() ||
      doc.querySelector('meta[name="twitter:image:src"]')?.getAttribute('content')?.trim() ||
      undefined;
    let topImageUrl = (article as { image?: string | null }).image ?? ogImage;
    if (topImageUrl && !/^https?:\/\//.test(topImageUrl)) {
      topImageUrl = undefined;
    }
    // Fallback: first content-like image inside the article body (skip ads/trackers/logos)
    if (!topImageUrl && (article as { content?: string }).content) {
      topImageUrl = findFirstContentImageInHtml((article as { content: string }).content, url);
    }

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

    return { title: rawTitle, contentPlain: textContent, topImageUrl: topImageUrl ?? undefined };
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
