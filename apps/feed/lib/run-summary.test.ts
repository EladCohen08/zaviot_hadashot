import { describe, expect, it } from 'vitest';
import { formatDuration, summarizeRun } from './run-summary';

describe('summarizeRun', () => {
  it('reads the current pipeline counters', () => {
    const s = summarizeRun({
      feeds: 24,
      feeds_failed: 3,
      inserted: 28,
      stories_new: 18,
      stories_grown: 10,
      summaries: 2,
      summaries_skipped_no_key: 40,
      embed_ms: 117358,
    });
    expect(s).toEqual({
      articlesAdded: 28,
      storiesCreated: 18,
      storiesUpdated: 10,
      summariesWritten: 2,
      summariesSkippedNoKey: 40,
      feedsTotal: 24,
      feedsFailed: 3,
    });
  });

  it('accepts older key spellings and leaves missing figures empty', () => {
    const s = summarizeRun({ stories_updated: 4, summarised: 3 });
    expect(s.storiesUpdated).toBe(4);
    expect(s.summariesWritten).toBe(3);
    expect(s.articlesAdded).toBeNull();
    expect(s.summariesSkippedNoKey).toBe(0);
  });
});

describe('formatDuration', () => {
  it('formats seconds, minutes and hours', () => {
    expect(formatDuration(null)).toBe('—');
    expect(formatDuration(45)).toBe('45 שנ׳');
    expect(formatDuration(120)).toBe('2 דק׳');
    expect(formatDuration(123)).toBe('2 דק׳ 3 שנ׳');
    expect(formatDuration(3900)).toBe('1 שע׳ 5 דק׳');
  });
});
