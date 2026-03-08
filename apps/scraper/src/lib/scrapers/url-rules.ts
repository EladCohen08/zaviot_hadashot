/**
 * URL heuristic engine for Israeli news discovery.
 * Scalable design: global blocklist + per-domain allowlist (no giant if/else).
 */

/** Allowed Hebrew source names (RSS source string). Used by Google News RSS to filter by source, not URL. */
export const ALLOWED_HEBREW_SOURCES = new Set([
  'ynet',
  'הארץ',
  'N12',
  'mako',
  'וואלה',
  'כאן',
  '14',
  'ישראל היום',
  'מעריב',
  'כלכליסט',
  'גלובס',
  'סרוגים',
  'כיפה',
  'אייס',
  'מקור ראשון',
  'ערוץ 7',
  'TheMarker',
  'עכשיו 14',
  'Ice',
]);

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type DomainKey = string;

/** Per-domain: array of path patterns the URL must match (at least one). */
export type DomainRules = Readonly<Record<DomainKey, readonly RegExp[]>>;

// ---------------------------------------------------------------------------
// Global blocklist (reject if URL contains any of these)
// ---------------------------------------------------------------------------

const GLOBAL_BLOCKLIST: readonly RegExp[] = [
  /#/,                    // fragment (#main, #footer)
  /mailto:/i,
  /javascript:/i,
  /tel:/i,
  /\/author\//i,
  /\/writer\//i,
  /\/כתבים\//,            // Hebrew: writers
  /\/category\//i,
  /\/tags\//i,
  /\/topic\//i,
  /\/label\//i,
  /login/i,
  /register/i,
  /cart/i,
  /subscription/i,
];

// ---------------------------------------------------------------------------
// Top 15+ Israeli news domains: allowed path patterns (must match at least one)
// ---------------------------------------------------------------------------

export const DOMAIN_RULES: DomainRules = {
  'ynet.co.il': [
    /\/article\//,
    /\/articles\//,
  ],
  'haaretz.co.il': [
    /\/ty-article\//,
    /\/ty-article-magazine\//,
    /\/news\//,
  ],
  'mako.co.il': [
    /\/Article-/,
    /\/news-/,
    /\/news-[a-z]+\//,
  ],
  'news.walla.co.il': [
    /\/item\//,
  ],
  'kan.org.il': [
    /\/content\/kan-news\//,
    /\/item\//,
  ],
  'now14.co.il': [
    /\/article\//,
    /\/archive\//,
  ],
  'israelhayom.co.il': [
    /\/news\//,
    /\/magazine\//,
    /\/article\//,
  ],
  'maariv.co.il': [
    /\/news\//,
    /\/journalists\/Article-/,
  ],
  'calcalist.co.il': [
    /\/article\//,
    /\/articles\//,
  ],
  'themarker.com': [
    /\/ty-article\//,
  ],
  'globes.co.il': [/\//],
  'makorrishon.co.il': [/\//],
  'srugim.co.il': [/\//],
  'kipa.co.il': [/\//],
  'ice.co.il': [/\//],
  'inn.co.il': [/\//],
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Normalize hostname for lookup: lowercase, strip www. */
export function normalizeHostname(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host.startsWith('www.') ? host.slice(4) : host;
  } catch {
    return '';
  }
}

/** True if URL is rejected by the global blocklist. */
export function isBlocked(url: string): boolean {
  return GLOBAL_BLOCKLIST.some((re) => re.test(url));
}

/** Domain key from allowlist if this host is allowed; otherwise null. */
export function getAllowedDomain(hostname: string): DomainKey | null {
  const normalized = hostname.toLowerCase().replace(/^www\./, '');
  return normalized in DOMAIN_RULES ? (normalized as DomainKey) : null;
}

/** True if URL matches at least one pattern for the given domain. */
export function matchesDomainRules(url: string, domain: DomainKey): boolean {
  const patterns = DOMAIN_RULES[domain];
  if (!patterns) return false;
  return patterns.some((re) => re.test(url));
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Returns true if the URL passes the global blocklist and belongs to a
 * configured domain and matches that domain's path rules.
 */
export function isUrlAllowed(url: string): boolean {
  if (isBlocked(url)) return false;

  const hostname = normalizeHostname(url);
  const domain = getAllowedDomain(hostname);
  if (domain === null) return false;

  return matchesDomainRules(url, domain);
}

/**
 * Filters an array of URLs to only those allowed by the heuristic engine.
 */
export function filterAllowedUrls(urls: string[]): string[] {
  return urls.filter(isUrlAllowed);
}
