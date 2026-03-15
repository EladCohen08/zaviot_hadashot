"use strict";
/**
 * URL heuristic engine for Israeli news discovery.
 * Scalable design: global blocklist + per-domain allowlist (no giant if/else).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DOMAIN_RULES = exports.ALLOWED_HEBREW_SOURCES = void 0;
exports.normalizeHostname = normalizeHostname;
exports.isBlocked = isBlocked;
exports.getAllowedDomain = getAllowedDomain;
exports.matchesDomainRules = matchesDomainRules;
exports.isUrlAllowed = isUrlAllowed;
exports.filterAllowedUrls = filterAllowedUrls;
/** Allowed Hebrew source names (RSS source string). Used by Google News RSS to filter by source, not URL. */
exports.ALLOWED_HEBREW_SOURCES = new Set([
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
// Global blocklist (reject if URL contains any of these)
// ---------------------------------------------------------------------------
const GLOBAL_BLOCKLIST = [
    /#/, // fragment (#main, #footer)
    /mailto:/i,
    /javascript:/i,
    /tel:/i,
    /\/author\//i,
    /\/writer\//i,
    /\/כתבים\//, // Hebrew: writers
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
exports.DOMAIN_RULES = {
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
function normalizeHostname(url) {
    try {
        const host = new URL(url).hostname.toLowerCase();
        return host.startsWith('www.') ? host.slice(4) : host;
    }
    catch {
        return '';
    }
}
/** True if URL is rejected by the global blocklist. */
function isBlocked(url) {
    return GLOBAL_BLOCKLIST.some((re) => re.test(url));
}
/** Domain key from allowlist if this host is allowed; otherwise null. */
function getAllowedDomain(hostname) {
    const normalized = hostname.toLowerCase().replace(/^www\./, '');
    return normalized in exports.DOMAIN_RULES ? normalized : null;
}
/** True if URL matches at least one pattern for the given domain. */
function matchesDomainRules(url, domain) {
    const patterns = exports.DOMAIN_RULES[domain];
    if (!patterns)
        return false;
    return patterns.some((re) => re.test(url));
}
// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------
/**
 * Returns true if the URL passes the global blocklist and belongs to a
 * configured domain and matches that domain's path rules.
 */
function isUrlAllowed(url) {
    if (isBlocked(url))
        return false;
    const hostname = normalizeHostname(url);
    const domain = getAllowedDomain(hostname);
    if (domain === null)
        return false;
    return matchesDomainRules(url, domain);
}
/**
 * Filters an array of URLs to only those allowed by the heuristic engine.
 */
function filterAllowedUrls(urls) {
    return urls.filter(isUrlAllowed);
}
