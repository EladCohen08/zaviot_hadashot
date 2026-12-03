import type { TopicSlug } from './types';

export interface Topic {
  slug: TopicSlug;
  label: string;
}

/** Nav order. Other topics have pages but no nav tab. */
export const TOPICS: Topic[] = [
  { slug: 'security', label: 'ביטחון' },
  { slug: 'politics', label: 'פוליטיקה' },
  { slug: 'economy', label: 'כלכלה' },
  { slug: 'tech', label: 'טכנולוגיה' },
  { slug: 'sports', label: 'ספורט' },
];

const LABELS: Record<TopicSlug, string> = {
  security: 'ביטחון',
  politics: 'פוליטיקה',
  economy: 'כלכלה',
  tech: 'טכנולוגיה',
  sports: 'ספורט',
  health: 'בריאות',
  society: 'חברה',
  world: 'עולם',
  crime: 'פלילים ומשפט',
  general: 'כללי',
};

export function topicLabel(slug: TopicSlug | null): string | null {
  return slug ? LABELS[slug] : null;
}

export function isTopicSlug(s: string): s is TopicSlug {
  return s in LABELS;
}

/**
 * Maps a stored topic or category value to a slug. Accepts the v2 enum
 * (SECURITY, POLITICS, ...), the old free-text categories ("Military / Security")
 * and Hebrew labels.
 */
export function toTopicSlug(raw: string | null | undefined): TopicSlug | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (s.includes('secur') || s.includes('military') || s.includes('defen') || s === 'ביטחון')
    return 'security';
  if (s.includes('polit') || s === 'פוליטיקה') return 'politics';
  if (s.includes('econ') || s.includes('business') || s.includes('financ') || s === 'כלכלה') return 'economy';
  if (s.includes('tech') || s.includes('science') || s === 'טכנולוגיה') return 'tech';
  if (s.includes('sport') || s === 'ספורט') return 'sports';
  if (s.includes('health') || s === 'בריאות') return 'health';
  if (s.includes('societ') || s === 'חברה') return 'society';
  if (s.includes('world') || s === 'עולם') return 'world';
  if (s.includes('crime') || s.includes('law') || s === 'פלילים ומשפט') return 'crime';
  if (s.includes('general') || s === 'כללי' || s === 'other') return 'general';
  return null;
}

/** The most common topic among a story's articles (ties: first seen). */
export function dominantTopic(values: Array<string | null | undefined>): TopicSlug | null {
  const counts = new Map<TopicSlug, number>();
  let best: TopicSlug | null = null;
  let bestN = 0;
  for (const v of values) {
    const slug = toTopicSlug(v);
    if (!slug || slug === 'general') continue;
    const n = (counts.get(slug) ?? 0) + 1;
    counts.set(slug, n);
    if (n > bestN) {
      best = slug;
      bestN = n;
    }
  }
  if (best) return best;
  return values.some((v) => toTopicSlug(v) === 'general') ? 'general' : null;
}

const PRISMA_TOPIC = {
  security: 'SECURITY',
  politics: 'POLITICS',
  economy: 'ECONOMY',
  tech: 'TECH',
  sports: 'SPORTS',
  health: 'HEALTH',
  society: 'SOCIETY',
  world: 'WORLD',
  crime: 'CRIME_LAW',
  general: 'GENERAL',
} as const satisfies Record<TopicSlug, string>;

/** Slug -> the v2 `Topic` enum value. */
export function toPrismaTopic(slug: TopicSlug): (typeof PRISMA_TOPIC)[TopicSlug] {
  return PRISMA_TOPIC[slug];
}
