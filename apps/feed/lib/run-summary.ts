/**
 * Turns a pipeline run's raw counters (pipeline_run.counts, ~20 keys) into the handful a person reads on /status.
 * Key names changed over the pipeline's life, so each figure accepts its old spellings too.
 */

export interface RunSummary {
  articlesAdded: number | null;
  storiesCreated: number | null;
  storiesUpdated: number | null;
  summariesWritten: number | null;
  /** Stories that wanted a summary but got none because no Gemini key is set. */
  summariesSkippedNoKey: number;
  feedsTotal: number | null;
  feedsFailed: number | null;
}

function pick(counts: Record<string, number>, ...keys: string[]): number | null {
  for (const k of keys) if (typeof counts[k] === 'number') return counts[k];
  return null;
}

export function summarizeRun(counts: Record<string, number>): RunSummary {
  return {
    articlesAdded: pick(counts, 'inserted'),
    storiesCreated: pick(counts, 'stories_new'),
    storiesUpdated: pick(counts, 'stories_grown', 'stories_updated'),
    summariesWritten: pick(counts, 'summaries', 'summarised', 'summarized'),
    summariesSkippedNoKey: pick(counts, 'summaries_skipped_no_key') ?? 0,
    feedsTotal: pick(counts, 'feeds'),
    feedsFailed: pick(counts, 'feeds_failed'),
  };
}

/** "45 שנ׳", "2 דק׳ 3 שנ׳", "1 שע׳ 5 דק׳". */
export function formatDuration(sec: number | null): string {
  if (sec === null || sec < 0) return '—';
  const s = Math.round(sec);
  if (s < 60) return `${s} שנ׳`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m} דק׳ ${s % 60} שנ׳` : `${m} דק׳`;
  return `${Math.floor(m / 60)} שע׳ ${m % 60} דק׳`;
}
