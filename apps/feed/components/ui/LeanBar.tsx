import { LEAN_LABEL, leanSegments } from '@/lib/lean';
import type { Coverage } from '@/lib/types';

const CLS = { left: 'l', center: 'c', right: 'r' } as const;

/** The coverage bar. Spatial: left segment is always physically left. */
export function LeanBar({ coverage, size }: { coverage: Coverage; size?: 'thin' | 'big' }) {
  const segs = leanSegments(coverage);
  const label =
    segs.length === 0 ? 'אין מקורות מסווגים' : segs.map((s) => `${LEAN_LABEL[s.lean]} ${s.count}`).join(', ');
  return (
    <div
      className={`lean${size ? ` ${size}` : ''}${segs.length === 0 ? ' unrated-only' : ''}`}
      role="img"
      aria-label={`פיזור הסיקור: ${label}`}
    >
      {segs.map((s) => (
        <i key={s.lean} className={CLS[s.lean]} style={{ width: `${s.pct}%` }} />
      ))}
    </div>
  );
}

export function LeanLegend({ coverage }: { coverage: Coverage }) {
  return (
    <div className="lean-legend num">
      {(['left', 'center', 'right'] as const).map((l) => (
        <span key={l}>
          <i className={`sw ${CLS[l]}`} />
          {LEAN_LABEL[l]} <b>{coverage[l]}</b>
        </span>
      ))}
      {coverage.unrated > 0 ? (
        <span>
          <i className="sw n" />
          ללא סיווג <b>{coverage.unrated}</b>
        </span>
      ) : null}
    </div>
  );
}
