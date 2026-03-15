'use client';

import { useEffect, useState, useMemo, useCallback } from 'react';
import Link from 'next/link';
import type { Article } from '@/app/types';
import { getDomainForFavicon } from '@/lib/source-domains';

const TZ = 'Asia/Jerusalem';
const FAVICON_URL = (domain: string, sz = 64) =>
  `https://www.google.com/s2/favicons?domain=${domain}&sz=${sz}`;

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

/** Short label for dedicated page: no "היום - תאריך", just היום / אתמול / date */
function getDateHeaderLabelShort(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const key = d.toLocaleDateString('en-CA', { timeZone: TZ });
  const now = new Date();
  const todayKey = now.toLocaleDateString('en-CA', { timeZone: TZ });
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayKey = yesterday.toLocaleDateString('en-CA', { timeZone: TZ });
  if (key === todayKey) return 'היום';
  if (key === yesterdayKey) return 'אתמול';
  return d.toLocaleDateString('he-IL', {
    timeZone: TZ,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

/** Walla feed sends times that display 3h ahead; subtract 3h for Walla only. */
function formatTime(iso: string | null, sourceName?: string | null): string {
  if (!iso) return '—';
  let d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  if (sourceName?.toLowerCase() === 'walla') {
    d = new Date(d.getTime() - 3 * 60 * 60 * 1000);
  }
  return d.toLocaleTimeString('he-IL', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: TZ,
  });
}

export default function MivzakimPage() {
  const [articles, setArticles] = useState<Article[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedSourceIds, setSelectedSourceIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    fetch('/api/flashes')
      .then((res) => {
        if (!res.ok) throw new Error(res.statusText);
        return res.json();
      })
      .then((data: Article[]) => {
        const list = Array.isArray(data) ? data : [];
        list.sort((a, b) => {
          const ta = a.published_at ? new Date(a.published_at).getTime() : 0;
          const tb = b.published_at ? new Date(b.published_at).getTime() : 0;
          return tb - ta;
        });
        setArticles(list);
      })
      .catch((err: unknown) => {
        setError((err as Error).message || 'שגיאה בטעינה');
      })
      .finally(() => setLoading(false));
  }, []);

  const sources = useMemo(() => {
    const seen = new Map<string, { key: string; name: string; domain: string }>();
    for (const a of articles) {
      const key = getSourceKey(a);
      if (seen.has(key)) continue;
      const domain = getDomainForFavicon(a.source, a.url);
      if (!domain) continue;
      seen.set(key, { key, name: a.source?.name ?? key, domain });
    }
    return Array.from(seen.values());
  }, [articles]);

  const filteredBySource = useMemo(() => {
    if (selectedSourceIds.size === 0) return articles;
    return articles.filter((a) => selectedSourceIds.has(getSourceKey(a)));
  }, [articles, selectedSourceIds]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return filteredBySource;
    return filteredBySource.filter((a) => {
      const title = (a.title ?? '').toLowerCase();
      const source = (a.source?.name ?? '').toLowerCase();
      return title.includes(q) || source.includes(q);
    });
  }, [filteredBySource, search]);

  const byDay = useMemo(() => {
    const map = new Map<string, Article[]>();
    for (const a of filtered) {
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
  }, [filtered]);

  const toggleSource = useCallback((key: string) => {
    setSelectedSourceIds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const clearFilters = useCallback(() => setSelectedSourceIds(new Set()), []);

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 border-b border-gray-800/50 bg-[#121214]/90 backdrop-blur supports-[backdrop-filter]:bg-[#121214]/80">
        <div className="mx-auto max-w-3xl px-4 py-3 space-y-3">
          <div className="flex items-center justify-between gap-4">
            <Link
              href="/"
              className="flex items-center gap-1.5 text-sm font-medium text-zinc-300 hover:text-white transition-colors"
              dir="ltr"
            >
              <span aria-hidden>←</span>
              <span>חזרה לדף הבית</span>
            </Link>
            <h1 className="text-lg font-semibold text-zinc-100">כל המבזקים</h1>
            <div className="w-24" aria-hidden />
          </div>
          <input
            type="search"
            placeholder="חפש לפי כותרת או מקור..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-lg border border-gray-700 bg-[#1E1E1E] px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none focus:ring-1 focus:ring-zinc-500"
            aria-label="חיפוש מבזקים"
          />
          {/* Source filter: same as main Mivzakim widget, non-sticky date headers below */}
          <div>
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
                        ? 'scale-105 ring-2 ring-amber-400/80 ring-offset-1 ring-offset-[#121214] shadow-[0_0_8px_rgba(251,191,36,0.28)]'
                        : 'scale-100 opacity-70 hover:opacity-100 hover:scale-[1.02]'
                      }
                    `}
                    aria-pressed={isSelected}
                    aria-label={`${src.name} ${isSelected ? 'פעיל' : 'לא פעיל'}`}
                  >
                    <span className="block h-9 w-9 rounded-full overflow-hidden bg-white/5">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={FAVICON_URL(src.domain, 128)}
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
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-6" dir="rtl">
        {loading && (
          <div className="space-y-3">
            {[1, 2, 3, 4, 5].map((i) => (
              <div
                key={i}
                className="h-12 rounded-md bg-white/5 animate-pulse"
                aria-hidden
              />
            ))}
          </div>
        )}

        {error && (
          <p className="text-sm text-red-300 text-right py-4">{error}</p>
        )}

        {!loading && !error && articles.length === 0 && (
          <p className="text-sm text-gray-400 text-right py-4">אין מבזקים זמינים.</p>
        )}

        {!loading && !error && articles.length > 0 && (
          <div className="space-y-8">
            {filtered.length === 0 ? (
              <p className="text-sm text-zinc-500 text-right py-4">
                {selectedSourceIds.size > 0 || search.trim()
                  ? 'אין תוצאות לפי הסינון או החיפוש.'
                  : 'אין מבזקים.'}
              </p>
            ) : (
              byDay.sortedKeys.map((dateKey) => {
                const items = byDay.map.get(dateKey) ?? [];
                const headerLabel = getDateHeaderLabelShort(items[0]?.published_at ?? null);
                return (
                  <section key={dateKey}>
                    <h2 className="sticky top-[7.25rem] z-10 text-sm font-semibold text-zinc-400 mb-3 py-1.5 border-b border-white/5 bg-[#121214]/95 backdrop-blur -mx-4 px-4">
                      {headerLabel}
                    </h2>
                    <ul className="space-y-0">
                      {items.map((article) => {
                        const domain = getDomainForFavicon(article.source, article.url);
                        const favicon = domain ? FAVICON_URL(domain) : null;
                        return (
                          <li key={article.id}>
                            <a
                              href={article.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center justify-between gap-3 py-3 px-3 -mx-3 rounded-lg hover:bg-zinc-800 transition-colors duration-150 border-b border-white/5 last:border-b-0"
                            >
                              <span
                                className="text-zinc-400 tabular-nums text-xs flex-shrink-0 w-10"
                                dir="ltr"
                              >
                                {formatTime(article.published_at, article.source?.name)}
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
                                  <div className="h-4 w-4 flex-shrink-0 rounded-full bg-white/10" />
                                )}
                                <span className="text-sm text-zinc-200 group-hover:text-white transition-colors flex-1 min-w-0 text-right">
                                  {article.title}
                                </span>
                              </div>
                            </a>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })
            )}
          </div>
        )}
      </main>
    </div>
  );
}
