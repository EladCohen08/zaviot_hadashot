'use client';

import { useEffect, useState } from 'react';
import { StoryCard } from './StoryCard';
import { Mivzakim } from './Mivzakim';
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
  const hasStories = !loading && stories.length > 0;

  const getSourceCount = (story: Story) => {
    const seen = new Set<string>();
    for (const article of story.articles ?? []) {
      const sourceKey =
        (article.source as { id?: string })?.id ??
        (article.source as { name?: string })?.name ??
        '';
      if (!sourceKey) continue;
      if (!seen.has(sourceKey)) {
        seen.add(sourceKey);
      }
    }
    return seen.size;
  };

  const sortedBySources = hasStories
    ? [...stories]
        .map((story) => ({ story, sourceCount: getSourceCount(story) }))
        .sort((a, b) => b.sourceCount - a.sourceCount)
    : [];

  const heroStory = sortedBySources[0]?.story ?? null;
  const heroId = heroStory?.id;

  const sidebarStories =
    sortedBySources.length > 1
      ? sortedBySources.slice(1, 4).map((entry) => entry.story)
      : [];

  const sidebarIds = new Set(sidebarStories.map((s) => s.id));

  const mainStories = hasStories
    ? stories.filter((story) => story.id !== heroId && !sidebarIds.has(story.id))
    : [];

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
        <div className="grid grid-cols-1 md:grid-cols-3 gap-12 p-4 sm:p-6 max-w-6xl mx-auto">
          <div className="h-72 sm:h-80 animate-pulse rounded-2xl bg-white/5 md:col-span-2" aria-hidden />
          <div className="h-72 sm:h-80 animate-pulse rounded-2xl bg-white/5" aria-hidden />
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-72 sm:h-80 animate-pulse rounded-2xl bg-white/5" aria-hidden />
          ))}
        </div>
      )}

      {!loading && stories.length === 0 && !error && (
        <div className="max-w-3xl mx-auto rounded-3xl border border-amber-300/60 bg-gradient-to-b from-zinc-950 via-zinc-950 to-black px-8 py-12 text-center shadow-[0_0_60px_rgba(251,191,36,0.2)]">
          <p className="text-xs font-semibold tracking-[0.2em] text-amber-300 uppercase mb-4">
            Zaviot · Live
          </p>
          <p className="text-2xl md:text-3xl font-extrabold text-amber-200 mb-4">
            נראה שהעמוד לא מגיב כרגע
          </p>
          <p className="text-sm md:text-base text-amber-100/90 mb-8">
            אנחנו מצטערים על התקלה ומאחלים לך המשך יום טוב.
          </p>
          <p className="text-lg md:text-xl font-bold text-amber-300">
            עם ישראל חי!
          </p>
        </div>
      )}

      {hasStories && (
        sidebarStories.length > 0 ? (
          <div className="flex flex-col lg:flex-row gap-10 max-w-7xl mx-auto p-4 sm:p-6">
            {/* Main column (right side in RTL) */}
            <div className="lg:w-[65%] flex flex-col gap-8">
              {heroStory && (
                <StoryCard story={heroStory} variant="hero" />
              )}
              {mainStories.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                  {mainStories.map((story) => (
                    <StoryCard key={story.id} story={story} variant="standard" />
                  ))}
                </div>
              )}
            </div>

            {/* Sidebar column (left side in layout) */}
            <div className="lg:w-[35%] flex flex-col gap-6">
              <Mivzakim />
              <section className="rounded-2xl bg-zinc-950/80 border border-white/10 p-4" dir="rtl">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-[13px] font-medium text-[#d1d5db] tracking-[0.05em]">
                    הכי מסוקר
                  </h2>
                </div>
                <div className="divide-y divide-gray-800/50">
                  {sidebarStories.slice(0, 3).map((story) => (
                    <div key={story.id} className="py-2 first:pt-0 last:pb-0">
                      <StoryCard story={story} variant="compact" />
                    </div>
                  ))}
                </div>
              </section>
            </div>
          </div>
        ) : (
          <div className="max-w-5xl mx-auto p-4 sm:p-6">
            {heroStory && (
              <div className="mb-8">
                <StoryCard story={heroStory} variant="hero" />
              </div>
            )}
            {mainStories.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                {mainStories.map((story) => (
                  <StoryCard key={story.id} story={story} variant="standard" />
                ))}
              </div>
            )}
          </div>
        )
      )}
    </div>
  );
}
