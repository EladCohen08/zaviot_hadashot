import type { StoryListItem } from './types';

export interface HomeFeed {
  lead: StoryListItem | null;
  stories: StoryListItem[];
  blindspot: StoryListItem | null;
}

/** Rows on the home page after the lead. */
export const HOME_LIMIT = 24;

/**
 * Lead = the story with the most outlets among those active in the last 24h of data;
 * the rest newest first; the blindspot card takes the newest blindspot that isn't the lead.
 */
export function arrangeFeed(all: StoryListItem[], limit = HOME_LIMIT): HomeFeed {
  if (all.length === 0) return { lead: null, stories: [], blindspot: null };
  const newest = Math.max(...all.map((s) => Date.parse(s.updatedAt)));
  const fresh = all.filter((s) => newest - Date.parse(s.updatedAt) <= 24 * 3600_000);
  const lead =
    [...fresh].sort((a, b) => b.coverage.total - a.coverage.total || b.articleCount - a.articleCount)[0] ??
    all[0];
  const blindspot = all.find((s) => s.blindspot && s.id !== lead.id) ?? null;
  return { lead, stories: all.filter((s) => s.id !== lead.id).slice(0, limit), blindspot };
}
