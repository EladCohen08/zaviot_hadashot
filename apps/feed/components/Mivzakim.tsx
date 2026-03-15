'use client';

import { useEffect, useState, useMemo, useCallback, type ReactNode } from 'react';
import Link from 'next/link';
import type { Article } from '@/app/types';
import { getDomainForFavicon } from '@/lib/source-domains';

const TZ = 'Asia/Jerusalem';

function getSourceKey(article: Article): string {
  return (
    article.source_id ||
    article.source?.id ||
    article.source?.name ||
    'unknown'
  );
}

function getDateKey(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-CA', { timeZone: TZ });
}

function getDateHeaderLabel(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const key = d.toLocaleDateString('en-CA', { timeZone: TZ });
  const now = new Date();
  const todayKey = now.toLocaleDateString('en-CA', { timeZone: TZ });
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayKey = yesterday.toLocaleDateString('en-CA', { timeZone: TZ });
  const dateStr = d.toLocaleDateString('he-IL', {
    timeZone: TZ,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  if (key === todayKey) return `היום - ${dateStr}`;
  if (key === yesterdayKey) return `אתמול - ${dateStr}`;
  return dateStr;
}

export function Mivzakim() {
  const [flashes, setFlashes] = useState<Article[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedSourceIds, setSelectedSourceIds] = useState<Set<string>>(new Set());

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
        list.sort((a, b) => {
          const ta = a.published_at ? new Date(a.published_at).getTime() : 0;
          const tb = b.published_at ? new Date(b.published_at).getTime() : 0;
          return tb - ta;
        });
        const perSourceLimit = 10;
        const counts = new Map<string, number>();
        const filtered: Article[] = [];
        for (const article of list) {
          const sourceKey = getSourceKey(article);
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

  const sources = useMemo(() => {
    const seen = new Map<string, { key: string; name: string; domain: string }>();
    for (const a of flashes) {
      const key = getSourceKey(a);
      if (seen.has(key)) continue;
      const domain = getDomainForFavicon(a.source, a.url);
      if (!domain) continue;
      seen.set(key, {
        key,
        name: a.source?.name ?? key,
        domain,
      });
    }
    return Array.from(seen.values());
  }, [flashes]);

  const filteredFlashes = useMemo(() => {
    if (selectedSourceIds.size === 0) return flashes;
    return flashes.filter((a) => selectedSourceIds.has(getSourceKey(a)));
  }, [flashes, selectedSourceIds]);

  const displayLimit = 20;
  const flashesToShow = useMemo(
    () => filteredFlashes.slice(0, displayLimit),
    [filteredFlashes]
  );

  const byDay = useMemo(() => {
    const map = new Map<string, Article[]>();
    for (const a of flashesToShow) {
      const key = getDateKey(a.published_at);
      if (!key) continue;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(a);
    }
    const sortedKeys = Array.from(map.keys()).sort((x, y) => {
      const [dx, dy] = [map.get(x)![0]?.published_at, map.get(y)![0]?.published_at];
      const tx = dx ? new Date(dx).getTime() : 0;
      const ty = dy ? new Date(dy).getTime() : 0;
      return ty - tx;
    });
    return { map, sortedKeys };
  }, [flashesToShow]);

  const toggleSource = useCallback((key: string) => {
    setSelectedSourceIds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const clearFilters = useCallback(() => {
    setSelectedSourceIds(new Set());
  }, []);

  const formatTime = (iso: string | null): string => {
    if (!iso) return 'עכשיו';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return 'עכשיו';
    return d.toLocaleTimeString('he-IL', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: TZ,
    });
  };

  const buildFaviconUrl = (domain: string, sz = 64) =>
    `https://www.google.com/s2/favicons?domain=${domain}&sz=${sz}`;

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
      {/* Filter: סנן לפי מקור */}
      <div className="mb-4">
        <p className="text-xs font-medium text-zinc-400 mb-2">סנן לפי מקור:</p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={clearFilters}
            className="text-xs text-zinc-400 hover:text-amber-400 transition-colors underline underline-offset-2"
          >
            הראה הכל
          </button>
          {sources.length > 0 && <span className="text-zinc-600">|</span>}
          {sources.map((src) => {
            const isSelected = selectedSourceIds.has(src.key);
            return (
              <button
                key={src.key}
                type="button"
                onClick={() => toggleSource(src.key)}
                title={src.name}
                className={`
                  flex-shrink-0 rounded-full p-0.5 transition-all duration-300 ease-out
                  ${isSelected
                    ? 'scale-105 ring-2 ring-amber-400/80 ring-offset-1 ring-offset-zinc-950 shadow-[0_0_8px_rgba(251,191,36,0.28)]'
                    : 'scale-100 opacity-70 hover:opacity-100 hover:scale-[1.02]'
                  }
                `}
                aria-pressed={isSelected}
                aria-label={`${src.name} ${isSelected ? 'פעיל' : 'לא פעיל'}`}
              >
                <span className="block h-9 w-9 rounded-full overflow-hidden bg-white/5">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={buildFaviconUrl(src.domain, 128)}
                    alt=""
                    className="h-full w-full object-contain"
                    width={36}
                    height={36}
                  />
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="relative">
        <div className="max-h-[350px] overflow-y-auto pr-1 space-y-4 scrollbar-thin scrollbar-track-transparent scrollbar-thumb-gray-700/80 scrollbar-hide [&::-webkit-scrollbar]:hidden [-ms-overflow-style:'none'] [scrollbar-width:'none']">
          {filteredFlashes.length === 0 && selectedSourceIds.size > 0 ? (
            <p className="text-xs text-zinc-500 text-right py-4">
              אין מבזקים למקורות שנבחרו.
            </p>
          ) : (
          byDay.sortedKeys.map((dateKey) => {
            const items = byDay.map.get(dateKey) ?? [];
            const headerLabel = getDateHeaderLabel(items[0]?.published_at ?? null);
            return (
              <section key={dateKey}>
                <h3
                  className="sticky top-0 z-10 py-1.5 mb-2 text-xs font-semibold text-zinc-400 bg-zinc-950/95 backdrop-blur border-b border-white/5 -mx-1 px-1"
                  style={{ position: 'sticky', top: 0, zIndex: 10 }}
                >
                  {headerLabel}
                </h3>
                <div className="space-y-0">
                  {items.map((article) => {
                    const time = formatTime(article.published_at);
                    const domain = getDomainForFavicon(article.source, article.url);
                    const favicon = domain ? buildFaviconUrl(domain, 64) : null;

                    return (
                      <a
                        key={article.id}
                        href={article.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-between gap-3 py-3 px-2 -mx-2 rounded-lg hover:bg-zinc-800 transition-colors duration-150 border-b border-gray-800/50 last:border-b-0"
                      >
                        <span
                          className="text-zinc-400 tabular-nums text-xs flex-shrink-0"
                          dir="ltr"
                        >
                          {time}
                        </span>
                        <div className="flex items-center gap-2 flex-1 min-w-0 justify-end">
                          {favicon ? (
                            <span className="h-4 w-4 flex-shrink-0 rounded-full overflow-hidden bg-white/10">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={favicon}
                                alt=""
                                className="h-full w-full object-contain"
                                width={16}
                                height={16}
                              />
                            </span>
                          ) : (
                            <div className="h-4 w-4 flex-shrink-0 rounded-full bg-zinc-800" />
                          )}
                          <p className="text-sm text-zinc-200 leading-snug text-right line-clamp-2">
                            {article.title}
                          </p>
                        </div>
                      </a>
                    );
                  })}
                </div>
              </section>
            );
          })
          )}
        </div>
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-zinc-950/95 via-zinc-950/40 to-transparent" />
      </div>
      <div className="mt-3 pt-3 border-t border-white/10 text-center">
        <Link
          href="/mivzakim"
          className="text-xs text-zinc-400 hover:text-amber-500/90 transition-colors"
        >
          לכל המבזקים ←
        </Link>
      </div>
    </Shell>
  );
}
