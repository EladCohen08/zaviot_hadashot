import type { Lean, Outlet } from './types';

/**
 * Source rows -> Outlet views. Lean, owner and sector live on Source (schema v2, seeded in packages/db).
 * The 5-point lean folds onto the 3 columns the same way the DB's blindspot rule does:
 * LEFT + CENTER_LEFT -> left, CENTER -> center, RIGHT + CENTER_RIGHT -> right.
 */

/** Not Israeli news publishers (Google News mirrors, foreign aggregators). Hidden everywhere. */
export const JUNK_NAMES = [
  'google news',
  'mix vale',
  'msn',
  'تسنیم',
  'passportnews',
  'bitcoin.com news',
  'x.com',
  'investing.com israel',
];
const JUNK = new Set(JUNK_NAMES.map((s) => s.toLowerCase()));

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

/** Owners as seeded (English) -> how a Hebrew reader knows them. Unknown owners show as seeded. */
const OWNER_HE: Record<string, string> = {
  'Jerusalem Post Group (Eli Azur)': 'קבוצת ג׳רוזלם פוסט (אלי עזור)',
  'Jerusalem Post Group (Eli Azur) since 2023': 'קבוצת ג׳רוזלם פוסט (אלי עזור), מאז 2023',
  'Altice (Patrick Drahi)': 'אלטיס (פטריק דרהי)',
  'Keshet Media Group': 'קבוצת קשת',
  'Yoav Yitzhak': 'יואב יצחק',
  'Haaretz Group (Schocken family)': 'קבוצת הארץ (משפחת שוקן)',
  'Yedioth Ahronoth Group (Mozes family)': 'קבוצת ידיעות אחרונות (משפחת מוזס)',
  'Israel Defense Forces (official)': 'צה״ל (אתר רשמי)',
  'Israel Defense Forces (public)': 'צה״ל (שידור ציבורי)',
  'Globes Publisher Itonut': 'גלובס מו״ל עיתונות',
  'Histadrut (General Federation of Labour)': 'ההסתדרות הכללית',
  'Hidabroot (non-profit)': 'הידברות (עמותה)',
  'Agudat Yisrael circle': 'חוגי אגודת ישראל',
  'Independent, reader-funded': 'עצמאי, במימון הקוראים',
  'The Times of Israel': 'טיימס אוף ישראל',
  'Adelson family': 'משפחת אדלסון',
  'Israeli Public Broadcasting Corporation (public)': 'תאגיד השידור הישראלי (ציבורי)',
  'Mida (non-profit)': 'מידה (עמותה)',
  'Israel Hayom group (Adelson family)': 'קבוצת ישראל היום (משפחת אדלסון)',
  Charlton: 'צ׳רלטון',
  'RGE Group': 'קבוצת RGE',
  'Yitzhak Mirilashvili': 'יצחק מירילשווילי',
  'Israel National News (Beit El yeshiva circle)': 'ישראל נשיונל ניוז (חוגי ישיבת בית אל)',
  'Reshet Media (Len Blavatnik / Access Industries)': 'רשת (לן בלווטניק / אקסס)',
  '972 – Advancement of Citizen Journalism (non-profit)': '972 – לקידום עיתונות אזרחית (עמותה)',
};

export function ownerLabel(v: string | null | undefined): string | null {
  const s = cleanOwner(v);
  return s ? (OWNER_HE[s] ?? s) : null;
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
    owner: ownerLabel(src.owner),
    sector: sectorLabel(src.sector),
    curated: src.curated === true,
  };
}
