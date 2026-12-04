import type { Coverage, Lean, Outlet, Side } from './types';

export const LEAN_LABEL: Record<Lean, string> = {
  left: 'שמאל',
  center: 'מרכז',
  right: 'ימין',
};

/** Spatial order of the spectrum: left is always physically left, even in RTL. */
export const LEAN_ORDER: Lean[] = ['left', 'center', 'right'];

/** Published blindspot rule (also on /methodology). */
export const BLINDSPOT_MIN_RATED = 3;
export const BLINDSPOT_SHARE = 0.8;

export function emptyCoverage(): Coverage {
  return { left: 0, center: 0, right: 0, unrated: 0, total: 0 };
}

/** Counts distinct outlets by lean. */
export function coverageOf(outlets: Pick<Outlet, 'id' | 'lean'>[]): Coverage {
  const c = emptyCoverage();
  const seen = new Set<string>();
  for (const o of outlets) {
    if (seen.has(o.id)) continue;
    seen.add(o.id);
    c.total += 1;
    if (o.lean) c[o.lean] += 1;
    else c.unrated += 1;
  }
  return c;
}

export function rated(c: Coverage): number {
  return c.left + c.center + c.right;
}

/** Bar segments in spatial order, as percentages of rated outlets (zero-width ones dropped). */
export function leanSegments(c: Coverage): { lean: Lean; pct: number; count: number }[] {
  const n = rated(c);
  if (n === 0) return [];
  return LEAN_ORDER.filter((l) => c[l] > 0).map((l) => ({ lean: l, count: c[l], pct: (c[l] / n) * 100 }));
}

/**
 * A story is a blindspot when at least 3 rated outlets cover it and at least 80% of them
 * sit on one side (left or right). Returns that side.
 */
export function blindspotSide(c: Coverage): Side | null {
  const n = rated(c);
  if (n < BLINDSPOT_MIN_RATED) return null;
  if (c.right / n >= BLINDSPOT_SHARE) return 'right';
  if (c.left / n >= BLINDSPOT_SHARE) return 'left';
  return null;
}

/** Short reading of the bar for list rows. Empty when there is nothing honest to say. */
export function coverageLabel(c: Coverage, blindspot: Side | null = blindspotSide(c)): string {
  if (blindspot) return blindspotBadge(blindspot, c);
  const n = rated(c);
  if (n < 2) return '';
  if (c.left > 0 && c.right > 0) {
    if (c.right / n >= 0.5) return 'נוטה ימינה';
    if (c.left / n >= 0.5) return 'נוטה שמאלה';
    return 'כיסוי מאוזן';
  }
  if (c.right / n >= 0.5) return 'נוטה ימינה';
  if (c.left / n >= 0.5) return 'נוטה שמאלה';
  if (c.left === 0 && c.right === 0) return 'מקורות מרכז';
  return c.right > 0 ? 'מרכז וימין' : 'מרכז ושמאל';
}

/** "Only" when the other side is silent, "almost only" when an outlet there reported too. */
export function blindspotBadge(side: Side, c?: Coverage): string {
  const other: Side = side === 'right' ? 'left' : 'right';
  const only = c && c[other] > 0 ? 'כמעט רק' : 'רק';
  return `${only} בתקשורת ${side === 'right' ? 'הימין' : 'השמאל'}`;
}

/** Who stayed silent, stated only as far as the counts support it. */
export function blindspotGap(c: Coverage, side: Side): string {
  const other: Side = side === 'right' ? 'left' : 'right';
  const otherLabel = LEAN_LABEL[other];
  if (c[other] === 0 && c.center === 0) return `אף כלי מרכז או ${otherLabel} לא דיווח.`;
  if (c[other] === 0) return `אף כלי ${otherLabel} לא דיווח.`;
  return '';
}
