import { describe, expect, it } from 'vitest';
import { clip, visualWord, visualWords } from './visual';

describe('Hebrew in visual order for the OG renderer', () => {
  it('reverses Hebrew letters', () => {
    expect(visualWord('הארץ')).toBe('ץראה');
  });
  it('keeps numbers and Latin intact and on the correct side', () => {
    expect(visualWord('ב-200')).toBe('200-ב');
    expect(visualWord('i24NEWS')).toBe('i24NEWS');
    expect(visualWord('i24NEWS,')).toBe(',i24NEWS');
    expect(visualWord('ל-3.5%')).toBe('3.5%-ל');
  });
  it('mirrors brackets and keeps trailing punctuation on the left', () => {
    expect(visualWord('(בדיקה)')).toBe('(הקידב)');
    expect(visualWord('עוזב:')).toBe(':בזוע');
  });
  it('keeps runs of Latin words together', () => {
    expect(visualWords('לפי The Times of Israel היום')).toEqual(['יפל', 'The Times of Israel', 'םויה']);
  });
  it('clips at a word boundary', () => {
    expect(clip('אחת שתיים שלוש ארבע', 12)).toBe('אחת שתיים…');
    expect(clip('קצר', 12)).toBe('קצר');
  });
});
