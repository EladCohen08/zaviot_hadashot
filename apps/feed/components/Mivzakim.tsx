'use client';

import { useEffect, useState, type ReactNode } from 'react';
import type { Article } from '@/app/types';
import { getDomainForFavicon } from '@/lib/source-domains';

export function Mivzakim() {
  const [flashes, setFlashes] = useState<Article[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    fetch('/api/flashes')
      .then((res) => {
        if (!res.ok) throw new Error(res.statusText);
        return res.json();
      })
      .then((data: Article[]) => {
        if (cancelled) return;
        const list = (Array.isArray(data) ? data : []).slice();
        // Ensure strict chronological order (newest first).
        list.sort((a, b) => {
          const ta = a.published_at ? new Date(a.published_at).getTime() : 0;
          const tb = b.published_at ? new Date(b.published_at).getTime() : 0;
          return tb - ta;
        });
        // Limit how much one source can dominate while preserving order.
        const perSourceLimit = 10;
        const counts = new Map<string, number>();
        const filtered: Article[] = [];
        for (const article of list) {
          const sourceKey =
            article.source_id ||
            (article.source?.id ?? article.source?.name ?? 'unknown');
          const used = counts.get(sourceKey) ?? 0;
          if (used >= perSourceLimit) continue;
          counts.set(sourceKey, used + 1);
          filtered.push(article);
        }
        setFlashes(filtered);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError((err as Error).message || 'שגיאה בטעינת המבזקים');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const formatTime = (iso: string | null): string => {
    if (!iso) return 'עכשיו';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return 'עכשיו';
    return d.toLocaleTimeString('he-IL', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'Asia/Jerusalem',
    });
  };

  const buildFaviconUrl = (domain: string) =>
    `https://www.google.com/s2/favicons?domain=${domain}&sz=64`;

const Shell = ({ children }: { children: ReactNode }) => (
    <section
      className="rounded-2xl bg-zinc-950/80 border border-white/10 p-4 overflow-hidden"
      dir="rtl"
    >
      <div className="flex items-center gap-2 mb-3">
        <div className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
        <h2 className="text-sm font-semibold tracking-wide text-zinc-100">
          מבזקים
        </h2>
      </div>
      {children}
    </section>
  );

  if (loading && flashes.length === 0) {
    return (
      <Shell>
        <div className="space-y-3">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-10 rounded-md bg-white/5 animate-pulse"
              aria-hidden
            />
          ))}
        </div>
      </Shell>
    );
  }

  if (error) {
    return (
      <Shell>
        <p className="text-xs text-red-300 text-right">שגיאה בטעינת המבזקים</p>
      </Shell>
    );
  }

  if (!flashes.length) {
    return (
      <Shell>
        <p className="text-xs text-gray-400 text-right">אין מבזקים זמינים כרגע.</p>
      </Shell>
    );
  }

  return (
    <Shell>
      <div className="relative">
        <div className="max-h-[350px] overflow-y-auto pr-1 space-y-2 scrollbar-thin scrollbar-track-transparent scrollbar-thumb-gray-700/80 scrollbar-hide [&::-webkit-scrollbar]:hidden [-ms-overflow-style:'none'] [scrollbar-width:'none']">
          {flashes.map((article) => {
            const time = formatTime(article.published_at);
            const domain = getDomainForFavicon(article.source, article.url);
            const favicon = domain ? buildFaviconUrl(domain) : null;

            return (
              <a
                key={article.id}
                href={article.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-start gap-3 py-3 border-b border-gray-800/50 last:border-b-0 group hover:bg-white/5 transition-colors rounded-lg px-2 -mx-2"
              >
                <div className="flex items-start gap-3 w-full" dir="rtl">
                  {/* Icon (Far Right) */}
                  {favicon ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={favicon}
                      alt={article.source?.name ?? ''}
                      className="h-4 w-4 mt-0.5 flex-shrink-0 rounded-sm bg-white/10 p-0.5"
                      width={16}
                      height={16}
                    />
                  ) : (
                    <div className="h-4 w-4 mt-0.5 flex-shrink-0 rounded-sm bg-zinc-800" />
                  )}

                  {/* Time (Middle, forced LTR so 20:30 doesn't flip) */}
                  <span
                    className="text-amber-500/90 font-bold tabular-nums text-xs mt-0.5 flex-shrink-0"
                    dir="ltr"
                  >
                    {time}
                  </span>

                  {/* Title (Left, fills remaining space) */}
                  <p className="text-sm text-zinc-200 leading-snug text-right flex-1">
                    {article.title}
                  </p>
                </div>
              </a>
            );
          })}
        </div>
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-zinc-950/95 via-zinc-950/40 to-transparent" />
      </div>
    </Shell>
  );
}

