import { formatWhen } from '@/lib/format';

/**
 * A <time> in Israel time. Adds the date when `at` is not on the same Israel day as `day`
 * (pass the newest data time); `day={null}` always shows the date.
 */
export function When({ at, day, className }: { at: string | null; day?: string | null; className?: string }) {
  if (!at) return null;
  return (
    <time dateTime={at} className={className}>
      {formatWhen(at, day === undefined ? at : (day ?? ''))}
    </time>
  );
}
