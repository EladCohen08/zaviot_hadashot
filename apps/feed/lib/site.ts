/** Public origin for absolute URLs (sitemap, robots, structured data). SITE_URL is set on Vercel. */
export const SITE_URL = (process.env.SITE_URL ?? 'https://zaviot.vercel.app').replace(/\/+$/, '');
export const SITE_NAME = 'זוויות חדשות';

/** JSON for a <script type="application/ld+json">, safe to inline (no closing tags). */
export function jsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}
