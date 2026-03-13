/**
 * Linear threshold interpolation for news clustering.
 *
 * PHILOSOPHY: We never touch the cross-encoder score.
 * We raise the "burden of proof" required to link two articles
 * the further apart they are in time.
 *
 * threshold(t) = BASE_THRESHOLD + (t / MAX_HOURS) * (MAX_THRESHOLD - BASE_THRESHOLD)
 *
 * Tunables: see cluster-config.ts (BASE_THRESHOLD, MAX_THRESHOLD, MAX_HOURS).
 */

import { BASE_THRESHOLD, MAX_HOURS, MAX_THRESHOLD } from './cluster-config';

const TRASH_REGEX = /הורוסקופ|מזל\s+(טלה|שור|תאומים|סרטן|אריה|בתולה|מאזניים|עקרב|קשת|גדי|דלי|דגים)|הגרלת\s+הלוטו|טוטו.*תוצאות|מזג\s+האוויר\s+ל|Investing\.com|פרשת\s+השבוע/;

const MS_PER_HOUR = 3_600_000;

export function applyHeuristics(
  score: number,
  titleA: string,
  titleB: string,
  publishedAtA: Date,
  publishedAtB: Date
): number {
  if (TRASH_REGEX.test(titleA) || TRASH_REGEX.test(titleB)) return 0;

  const hoursApart =
    Math.abs(publishedAtA.getTime() - publishedAtB.getTime()) / MS_PER_HOUR;

  if (hoursApart > MAX_HOURS) return 0;

  const required = BASE_THRESHOLD + (hoursApart / MAX_HOURS) * (MAX_THRESHOLD - BASE_THRESHOLD);
  return score >= required ? score : 0;
}
