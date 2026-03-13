import { formatDistanceToNow } from 'date-fns';
import { he } from 'date-fns/locale';

/**
 * Returns Hebrew relative time for "last updated" (e.g. "לפני 10 דקות").
 * Uses date-fns with Hebrew locale.
 */
export function relativeTimeHe(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return '';
  return formatDistanceToNow(d, { addSuffix: true, locale: he });
}
