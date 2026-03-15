/**
 * Known source name -> domain for favicon when homepage_url is null and article.url is news.google.com.
 * Keys are normalized (lowercase, trimmed); add variants as needed.
 */
const SOURCE_NAME_TO_DOMAIN: Record<string, string> = {
  'ynet': 'ynet.co.il',
  'walla': 'walla.co.il',
  'n12': 'mako.co.il',
  'mako': 'mako.co.il',
  'haaretz': 'haaretz.co.il',
  'הארץ': 'haaretz.co.il',
  'maariv': 'maariv.co.il',
  'מעריב': 'maariv.co.il',
  'israel hayom': 'israelhayom.co.il',
  'ישראל היום': 'israelhayom.co.il',
  'calcalist': 'calcalist.co.il',
  'כלכליסט': 'calcalist.co.il',
  'themarker': 'themarker.com',
  'גלובס': 'globes.co.il',
  'globes': 'globes.co.il',
  'arutz 7': 'inn.co.il',
  'ערוץ 7': 'inn.co.il',
  'inn': 'inn.co.il',
  'kikar hashabbat': 'kikar.co.il',
  'כיכר השבת': 'kikar.co.il',
  'makor rishon': 'makorrishon.co.il',
  'מקור ראשון': 'makorrishon.co.il',
  'channel 14': 'c14.co.il',
  'ערוץ 14': 'c14.co.il',
  'srugim': 'srugim.co.il',
  'סרוגים': 'srugim.co.il',
};

function normalizeNameForLookup(name: string): string {
  return (name ?? '').trim().toLowerCase();
}

/**
 * Best domain for favicon: homepage origin, or article URL host (if not news.google.com), or known map by source name.
 */
export function getDomainForFavicon(
  source: { name?: string | null; homepage_url?: string | null } | null | undefined,
  articleUrl: string | null | undefined
): string {
  if (!source) return '';

  const homepage = source.homepage_url;
  if (homepage) {
    try {
      const host = new URL(homepage).hostname;
      if (host && host !== 'unknown.local') return host;
    } catch {
      // fall through
    }
  }

  if (articleUrl) {
    try {
      const host = new URL(articleUrl).hostname;
      if (host && host !== 'news.google.com') return host;
    } catch {
      // fall through
    }
  }

  const name = source.name ?? '';
  const key = normalizeNameForLookup(name);
  if (SOURCE_NAME_TO_DOMAIN[key]) return SOURCE_NAME_TO_DOMAIN[key];
  return '';
}
