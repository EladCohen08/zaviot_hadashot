'use client';

import { useMemo } from 'react';

type SourceCount = { name: string; count: number; id: string };

type Props = {
  sources: SourceCount[];
  className?: string;
};

export function SourceBar({ sources, className = '' }: Props) {
  const total = useMemo(() => sources.reduce((s, x) => s + x.count, 0), [sources]);
  const segments = useMemo(
    () =>
      total > 0
        ? sources.map((s) => ({
            ...s,
            pct: Math.max((s.count / total) * 100, 2),
          }))
        : [],
    [sources, total]
  );

  if (segments.length === 0) return null;

  const colors = [
    'bg-blue-500',
    'bg-emerald-500',
    'bg-amber-500',
    'bg-rose-500',
    'bg-violet-500',
    'bg-cyan-500',
  ];

  return (
    <div className={className}>
      <div className="flex h-2 w-full overflow-hidden rounded-full bg-surface-200">
        {segments.map((seg, i) => (
          <div
            key={seg.id}
            className={`${colors[i % colors.length]} transition-all duration-300`}
            style={{ width: `${seg.pct}%` }}
            title={`${seg.name}: ${seg.count}`}
          />
        ))}
      </div>
      <p className="mt-1 text-xs text-surface-500">
        {segments.map((s) => `${s.name} (${s.count})`).join(' · ')}
      </p>
    </div>
  );
}
