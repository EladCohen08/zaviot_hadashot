import type { Lean, Outlet } from './types';

/**
 * Source rows -> Outlet views. Lean, owner and sector live on Source (schema v2, seeded in packages/db).
 * The 5-point lean folds onto the 3 columns the same way the DB's blindspot rule does:
 * LEFT + CENTER_LEFT -> left, CENTER -> center, RIGHT + CENTER_RIGHT -> right.
 */

/** Not Israeli news publishers (Google News mirrors, foreign aggregators). Hidden everywhere. */
const JUNK = new Set(
  [
    'google news',
    'mix vale',
    'msn',
    'تسنیم',
    'passportnews',
    'bitcoin.com news',
    'x.com',
    'investing.com israel',
  ].map((s) => s.toLowerCase()),
);

export function isJunkSource(name: string): boolean {
  return JUNK.has(name.trim().toLowerCase());
}

/** 'LEFT' | 'CENTER_LEFT' | 'left' ... -> 3-column lean. */
export function parseLean(v: string | null | undefined): Lean | null {
  if (!v) return null;
  const s = v.trim().toLowerCase();
  if (s.includes('left')) return 'left';
  if (s.includes('right')) return 'right';
  if (s.includes('center') || s.includes('centre')) return 'center';
  return null;
}

const SECTOR_LABEL: Record<string, string | null> = {
  GENERAL: null,
  BUSINESS: 'כלכלי',
  SPORTS: 'ספורט',
  HAREDI: 'חרדי',
  RELIGIOUS_ZIONIST: 'דתי־לאומי',
  ARAB: 'ערבי',
  LOCAL: 'מקומי',
  OFFICIAL: 'רשמי',
};

export function sectorLabel(v: string | null | undefined): string | null {
  if (!v) return null;
  return SECTOR_LABEL[v.toUpperCase()] ?? null;
}

/** Owner text for display: drops the seed's internal "(verify ...)" notes. */
export function cleanOwner(v: string | null | undefined): string | null {
  if (!v) return null;
  const s = v
    .replace(/\s*\((?:verify|to verify)[^)]*\)/gi, '')
    .replace(/,\s*verify[^)]*/gi, '')
    .trim();
  return s || null;
}

export function slugify(name: string): string {
  const s = name
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/[^a-z0-9֐-׿]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s || 'source';
}

export interface RawSource {
  id: string;
  name: string;
  slug?: string | null;
  lean?: string | null;
  owner?: string | null;
  sector?: string | null;
  curated?: boolean | null;
}

export function toOutlet(src: RawSource): Outlet {
  return {
    id: src.id,
    name: src.name.trim(),
    slug: src.slug || slugify(src.name),
    lean: parseLean(src.lean),
    owner: cleanOwner(src.owner),
    sector: sectorLabel(src.sector),
  };
}
