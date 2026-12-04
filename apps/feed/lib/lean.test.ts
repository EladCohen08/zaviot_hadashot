import { describe, expect, it } from 'vitest';
import { blindspotGap, blindspotSide, coverageLabel, coverageOf, leanSegments } from './lean';

const o = (id: string, lean: 'left' | 'center' | 'right' | null) => ({ id, lean });

describe('coverageOf', () => {
  it('counts distinct outlets by lean', () => {
    const c = coverageOf([o('a', 'left'), o('b', 'center'), o('b', 'center'), o('c', 'right'), o('d', null)]);
    expect(c).toEqual({ left: 1, center: 1, right: 1, unrated: 1, total: 4 });
  });
});

describe('leanSegments', () => {
  it('keeps spatial order left, center, right and drops empty sides', () => {
    const segs = leanSegments({ left: 0, center: 1, right: 3, unrated: 2, total: 6 });
    expect(segs.map((s) => s.lean)).toEqual(['center', 'right']);
    expect(segs[1].pct).toBe(75);
  });
  it('is empty when nothing is rated', () => {
    expect(leanSegments({ left: 0, center: 0, right: 0, unrated: 3, total: 3 })).toEqual([]);
  });
});

describe('blindspotSide', () => {
  it('needs 3 rated outlets', () => {
    expect(blindspotSide({ left: 0, center: 0, right: 2, unrated: 5, total: 7 })).toBeNull();
  });
  it('fires at 80% on one side', () => {
    expect(blindspotSide({ left: 0, center: 1, right: 4, unrated: 0, total: 5 })).toBe('right');
    expect(blindspotSide({ left: 3, center: 0, right: 0, unrated: 0, total: 3 })).toBe('left');
  });
  it('does not fire for a center-heavy story', () => {
    expect(blindspotSide({ left: 0, center: 5, right: 0, unrated: 0, total: 5 })).toBeNull();
  });
  it('does not fire below 80%', () => {
    expect(blindspotSide({ left: 1, center: 0, right: 3, unrated: 0, total: 4 })).toBeNull();
  });
});

describe('coverageLabel', () => {
  it('reads balance, lean and one-sidedness', () => {
    expect(coverageLabel({ left: 1, center: 4, right: 2, unrated: 0, total: 7 })).toBe('כיסוי מאוזן');
    expect(coverageLabel({ left: 0, center: 2, right: 2, unrated: 0, total: 4 })).toBe('נוטה ימינה');
    expect(coverageLabel({ left: 0, center: 0, right: 3, unrated: 0, total: 3 })).toBe('רק בתקשורת הימין');
    expect(coverageLabel({ left: 1, center: 0, right: 5, unrated: 0, total: 6 })).toBe(
      'כמעט רק בתקשורת הימין',
    );
    expect(coverageLabel({ left: 0, center: 3, right: 0, unrated: 0, total: 3 })).toBe('מקורות מרכז');
  });
  it('says nothing with fewer than 2 rated outlets', () => {
    expect(coverageLabel({ left: 0, center: 1, right: 0, unrated: 4, total: 5 })).toBe('');
  });
});

describe('blindspotGap', () => {
  it('only claims silence the counts support', () => {
    expect(blindspotGap({ left: 0, center: 0, right: 3, unrated: 0, total: 3 }, 'right')).toBe(
      'אף כלי מרכז או שמאל לא דיווח.',
    );
    expect(blindspotGap({ left: 0, center: 1, right: 4, unrated: 0, total: 5 }, 'right')).toBe(
      'אף כלי שמאל לא דיווח.',
    );
  });
});
