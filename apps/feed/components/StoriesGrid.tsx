'use client';

import { useEffect, useState } from 'react';
import { StoryCard } from './StoryCard';
import type { Story } from '@/app/types';

type Props = { query: string };

export function StoriesGrid({ query }: Props) {
  const [stories, setStories] = useState<Story[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      const q = query.trim();
      const url = q ? `/api/stories?q=${encodeURIComponent(q)}` : '/api/stories';
      setLoading(true);
      setError(null);
      setOffline(false);
      fetch(url, { signal: controller.signal })
        .then((r) => {
          if (!r.ok) throw new Error(r.statusText);
          setOffline(r.headers.get('X-Stories-Offline') === '1');
          return r.json();
        })
        .then(setStories)
        .catch((e) => {
          if (e.name !== 'AbortError') setError(e.message);
        })
        .finally(() => setLoading(false));
    }, 300);

    return () => {
      controller.abort();
      clearTimeout(timeout);
    };
  }, [query]);

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-rose-800">
          <p className="font-medium">שגיאה בטעינת הסיפורים</p>
          <p className="mt-1 text-sm">{error}</p>
          <p className="mt-2 text-xs">
            ודא ש־DATABASE_URL מוגדר ב־.env.local (העתק מ-.env שבשורש הפרויקט).
          </p>
        </div>
      )}

      {loading && (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div
              key={i}
              className="h-80 animate-pulse rounded-2xl bg-surface-200"
              aria-hidden
            />
          ))}
        </div>
      )}

      {!loading && stories.length === 0 && !error && (
        <div className={`rounded-xl border p-12 text-center ${offline ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-surface-200 bg-surface-50 text-surface-600'}`}>
          <p className="font-medium">{offline ? 'המסד נתונים לא זמין כרגע' : 'לא נמצאו סיפורים תואמים'}</p>
          <p className="mt-1 text-sm">
            {offline
              ? 'החיבור ל־Supabase נכשל (רשת או DNS). נסה שוב בעוד רגע.'
              : 'נסה מונח חיפוש אחר או הרץ את הצינור (fetch → embed → cluster) כדי ליצור סיפורים חדשים.'}
          </p>
        </div>
      )}

      {!loading && stories.length > 0 && (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {stories.map((story) => (
            <StoryCard key={story.id} story={story} />
          ))}
        </div>
      )}
    </div>
  );
}
