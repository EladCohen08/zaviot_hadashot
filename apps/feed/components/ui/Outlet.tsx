import Link from 'next/link';
import type { Lean, Outlet } from '@/lib/types';

export function leanClass(lean: Lean | null): string {
  if (lean === 'left') return 'l';
  if (lean === 'right') return 'r';
  if (lean === 'center') return 'c';
  return 'n';
}

export function Swatch({ lean }: { lean: Lean | null }) {
  return <i className={`sw ${leanClass(lean)}`} aria-hidden="true" />;
}

/** An outlet's name, linked to its page when it has one. */
export function OutletName({ outlet }: { outlet: Outlet }) {
  return outlet.curated ? (
    <Link href={`/source/${outlet.slug}`} className="outlet-link">
      {outlet.name}
    </Link>
  ) : (
    <>{outlet.name}</>
  );
}

export function OutletChips({ outlets, max = 6 }: { outlets: Outlet[]; max?: number }) {
  const shown = outlets.slice(0, max);
  const rest = outlets.length - shown.length;
  return (
    <div className="chips">
      {shown.map((o) =>
        o.curated ? (
          <Link key={o.id} href={`/source/${o.slug}`} className={`chip ${leanClass(o.lean)}`}>
            {o.name}
          </Link>
        ) : (
          <span key={o.id} className={`chip ${leanClass(o.lean)}`}>
            {o.name}
          </span>
        ),
      )}
      {rest > 0 ? <span className="more num">+{rest}</span> : null}
    </div>
  );
}

/** A typographic mark for an outlet (no logos): its number if it has one, else its initials. */
export function outletMark(name: string): string {
  const digits = name.match(/\d{2,3}/);
  if (digits) return digits[0];
  const words = name
    .replace(/["״׳']/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return '·';
  if (/^[a-z]/i.test(words[0])) return words[0][0];
  return words.length > 1 ? `${words[0][0]}${words[1][0]}` : words[0][0];
}

/** Overlapping roundels, one per outlet, ringed in its lean colour: who covered it, at a glance. */
export function OutletMarks({ outlets, max = 5 }: { outlets: Outlet[]; max?: number }) {
  const shown = outlets.slice(0, max);
  const rest = outlets.length - shown.length;
  return (
    <span className="marks" aria-hidden="true">
      {shown.map((o) => (
        <i key={o.id} className={`mk ${leanClass(o.lean)}`} title={o.name}>
          {outletMark(o.name)}
        </i>
      ))}
      {rest > 0 ? <i className="mk more num">+{rest}</i> : null}
    </span>
  );
}
