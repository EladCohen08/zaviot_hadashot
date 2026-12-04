'use client';

import { useEffect, useState } from 'react';
import type { Coverage, Lean } from '@/lib/types';
import { LeanBar } from '../ui/LeanBar';

/**
 * "התפריט שלך": which side of the map the reader's clicks come from.
 * localStorage only, no accounts, nothing leaves the browser. Keeps the last 7 days.
 */
const KEY = 'zaviot.diet.v1';
const WEEK = 7 * 24 * 3600_000;

interface Diet {
  stories: Record<string, number>;
  clicks: { lean: Lean | null; at: number }[];
}

export function load(): Diet {
  try {
    const raw = localStorage.getItem(KEY);
    const d = raw ? (JSON.parse(raw) as Diet) : null;
    const now = Date.now();
    return {
      stories: Object.fromEntries(Object.entries(d?.stories ?? {}).filter(([, t]) => now - t < WEEK)),
      clicks: (d?.clicks ?? []).filter((c) => now - c.at < WEEK),
    };
  } catch {
    return { stories: {}, clicks: [] };
  }
}

function save(d: Diet) {
  try {
    localStorage.setItem(KEY, JSON.stringify(d));
  } catch {
    /* storage full or blocked */
  }
}

const SIDE_TEXT: Record<Lean, string> = { left: 'שמאל', center: 'מרכז', right: 'ימין' };

export function MediaDiet() {
  const [diet, setDiet] = useState<Diet | null>(null);
  useEffect(() => setDiet(load()), []);

  const cov: Coverage = { left: 0, center: 0, right: 0, unrated: 0, total: 0 };
  for (const c of diet?.clicks ?? []) {
    cov.total += 1;
    if (c.lean) cov[c.lean] += 1;
    else cov.unrated += 1;
  }
  const storyCount = Object.keys(diet?.stories ?? {}).length;
  const top = (['left', 'center', 'right'] as const).reduce<Lean | null>(
    (best, l) => (cov[l] > 0 && (!best || cov[l] > cov[best]) ? l : best),
    null,
  );

  return (
    <div className="diet">
      <LeanBar coverage={cov} />
      <p className="small muted">
        {cov.total === 0
          ? storyCount > 0
            ? `פתחתם ${storyCount} סיפורים השבוע. כשתלחצו על כותרת של מקור, נראה כאן מאיזה צד של המפה אתם קוראים.`
            : 'כשתקראו כתבות דרך האתר, נראה כאן מאיזה צד של המפה הן מגיעות.'
          : `קראתם ${cov.total} כתבות מ־${storyCount || 1} סיפורים השבוע. רוב הקריאה שלכם ממקורות ${top ? SIDE_TEXT[top] : 'ללא סיווג'}.`}
      </p>
    </div>
  );
}

/** Mounted on a story page: records the visit and clicks on outlet headlines (`data-lean` links). */
export function TrackReading({ storyId }: { storyId: string }) {
  useEffect(() => {
    const d = load();
    d.stories[storyId] = Date.now();
    save(d);
    function onClick(e: MouseEvent) {
      const a = (e.target as HTMLElement | null)?.closest<HTMLElement>('a[data-lean]');
      if (!a) return;
      const v = a.dataset.lean;
      const lean: Lean | null = v === 'left' || v === 'center' || v === 'right' ? v : null;
      const next = load();
      next.stories[storyId] = Date.now();
      next.clicks.push({ lean, at: Date.now() });
      save(next);
    }
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [storyId]);
  return null;
}
