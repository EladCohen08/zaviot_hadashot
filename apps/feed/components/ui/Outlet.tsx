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

export function OutletChips({ outlets, max = 6 }: { outlets: Outlet[]; max?: number }) {
  const shown = outlets.slice(0, max);
  const rest = outlets.length - shown.length;
  return (
    <div className="chips">
      {shown.map((o) => (
        <span key={o.id} className={`chip ${leanClass(o.lean)}`}>
          {o.name}
        </span>
      ))}
      {rest > 0 ? <span className="more num">+{rest}</span> : null}
    </div>
  );
}
