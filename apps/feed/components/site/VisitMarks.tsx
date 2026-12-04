'use client';

import { useEffect, useState } from 'react';
import { formatAge } from '@/lib/format';
import { isNew, nextClock, type VisitClock } from '@/lib/visits';
import { load as loadDiet } from './MediaDiet';

const KEY = 'zaviot.visit.v1';

function loadClock(): VisitClock | null {
  try {
    const raw = localStorage.getItem(KEY);
    const v = raw ? (JSON.parse(raw) as VisitClock) : null;
    return v && typeof v.last === 'number' && typeof v.prev === 'number' ? v : null;
  } catch {
    return null;
  }
}

/**
 * Marks story rows as new since the reader's previous visit, or as already read, and says how many are new.
 * Reads only this browser's localStorage; the rows stay server-rendered (we set data attributes on them).
 */
export function VisitMarks() {
  const [info, setInfo] = useState<{ n: number; prev: number } | null>(null);
  useEffect(() => {
    const clock = nextClock(loadClock(), Date.now());
    try {
      localStorage.setItem(KEY, JSON.stringify(clock));
    } catch {
      /* storage blocked */
    }
    const read = loadDiet().stories;
    let n = 0;
    for (const el of document.querySelectorAll<HTMLElement>('[data-story]')) {
      const id = el.dataset.story ?? '';
      const wasRead = id in read;
      if (wasRead) el.dataset.read = '1';
      if (isNew(el.dataset.at, clock, wasRead)) {
        el.dataset.new = '1';
        n += 1;
      }
    }
    setInfo({ n, prev: clock.prev });
  }, []);

  if (!info || info.n === 0) return null;
  return (
    <p className="since" role="status">
      <b className="num">{info.n}</b> {info.n === 1 ? 'סיפור חדש' : 'סיפורים חדשים'} מאז הביקור הקודם שלך (
      {formatAge(new Date(info.prev))})
    </p>
  );
}
