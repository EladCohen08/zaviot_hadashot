import * as cheerio from 'cheerio';

const MAX_AGE_HOURS = 24;

export interface BouncerResult {
  isValid: boolean;
  publishedAt?: Date;
}

/**
 * Metadata bouncer: decides if HTML is a valid recent article using
 * JSON-LD (NewsArticle/Article) and Open Graph (og:type, article:published_time).
 * Returns false if not an article, date is missing, or date is older than 24 hours.
 */
export function shouldProcessArticle(html: string): BouncerResult {
  const $ = cheerio.load(html);

  let isArticle = false;
  let publishedAt: Date | undefined;

  // 1. JSON-LD: look for @type "NewsArticle" or "Article" and datePublished
  $('script[type="application/ld+json"]').each((_, el) => {
    const text = $(el).html();
    if (!text) return;
    try {
      const data = JSON.parse(text) as
        | { '@type'?: string; datePublished?: string }
        | { '@graph'?: Array<{ '@type'?: string; datePublished?: string }> }
        | Array<{ '@type'?: string; datePublished?: string }>;
      const items: Array<{ '@type'?: string; datePublished?: string }> = Array.isArray(data)
        ? data
        : data && typeof data === 'object' && Array.isArray((data as { '@graph'?: unknown })['@graph'])
          ? (data as { '@graph': Array<{ '@type'?: string; datePublished?: string }> })['@graph']
          : [data as { '@type'?: string; datePublished?: string }];
      for (const item of items) {
        const type = item && typeof item === 'object' && item['@type'];
        if (type === 'NewsArticle' || type === 'Article') {
          isArticle = true;
          const dateStr = item.datePublished;
          if (dateStr) {
            const d = new Date(dateStr);
            if (!Number.isNaN(d.getTime())) publishedAt = d;
          }
        }
      }
    } catch {
      // ignore invalid JSON
    }
  });

  // 2. Open Graph: og:type "article" and article:published_time
  $('meta[property="og:type"]').each((_, el) => {
    const content = $(el).attr('content')?.toLowerCase();
    if (content === 'article') isArticle = true;
  });
  $('meta[property="article:published_time"]').each((_, el) => {
    const content = $(el).attr('content');
    if (content) {
      const d = new Date(content);
      if (!Number.isNaN(d.getTime())) publishedAt = publishedAt ?? d;
    }
  });

  if (!isArticle || !publishedAt) {
    return { isValid: false };
  }

  const cutoff = new Date(Date.now() - MAX_AGE_HOURS * 60 * 60 * 1000);
  if (publishedAt < cutoff) {
    return { isValid: false };
  }

  return { isValid: true, publishedAt };
}
