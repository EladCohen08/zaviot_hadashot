'use client';

import { useEffect, useState, useMemo, useCallback } from 'react';
import Link from 'next/link';
import type { Article } from '@/app/types';
import { getDomainForFavicon } from '@/lib/source-domains';

const TZ = 'Asia/Jerusalem';
const TODAY_KEY = () =>
  new Date().toLocaleDateString('en-CA', { timeZone: TZ });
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
  const [activeDateKey, setActiveDateKey] = useState<string>('');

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

  // Default active date to first (most recent) day before any scroll
  useEffect(() => {
    if (byDay.sortedKeys.length > 0 && !activeDateKey) setActiveDateKey(byDay.sortedKeys[0]);
  }, [byDay.sortedKeys, activeDateKey]);

  // IntersectionObserver: update date when a section's header would hit the sticky bar
  const RADAR_BAR_TRIGGER_PX = 56;
  useEffect(() => {
    if (byDay.sortedKeys.length === 0) return;
    const sections = document.querySelectorAll<HTMLElement>('section.date-section[data-date]');
    if (sections.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting);
        if (visible.length === 0) return;
        const topmost = visible.sort(
          (a, b) =>
            (a.boundingClientRect?.top ?? 0) - (b.boundingClientRect?.top ?? 0)
        )[0];
        const key = (topmost.target as HTMLElement).dataset.date ?? '';
        if (key) setActiveDateKey(key);
      },
      {
        root: null,
        rootMargin: `-${RADAR_BAR_TRIGGER_PX}px 0px -80% 0px`,
        threshold: 0,
      }
    );
    sections.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [byDay.sortedKeys, filtered.length]);

  const radarLabel =
    activeDateKey && byDay.map.has(activeDateKey)
      ? getDateHeaderLabelShort(byDay.map.get(activeDateKey)?.[0]?.published_at ?? null)
      : byDay.sortedKeys[0]
        ? getDateHeaderLabelShort(byDay.map.get(byDay.sortedKeys[0])?.[0]?.published_at ?? null)
        : 'היום';

  return (
    <div className="min-h-screen bg-[#0A0A0A]" dir="rtl">
      <header className="border-b border-white/5 bg-[#0A0A0A]" dir="rtl">
        <div className="mx-auto max-w-3xl w-full px-4 py-4 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2 shrink-0" dir="rtl">
              <Link
                href="/"
                className="text-[13px] text-[#6b7280] hover:text-[#9ca3af] transition-colors"
                dir="rtl"
              >
                <span aria-hidden>→</span> ראשי
              </Link>
              <span className="text-[12px] text-[#4b5563]" aria-hidden>
                {new Date().toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long' })}
              </span>
            </div>
            <h1 className="text-[13px] font-medium text-[#d1d5db] tracking-[0.05em] text-right">כל המבזקים</h1>
            <div className="w-24" aria-hidden />
          </div>
          <input
            type="search"
            placeholder="חפש סיפור או מקור..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-full border border-gray-700 bg-[#1E1E1E] px-4 py-2 text-[14px] text-[#d1d5db] placeholder:text-[#6b7280] shadow-inner outline-none transition focus:border-accent focus:bg-[#1E1E1E] focus:ring-2 focus:ring-accent/30 text-right"
            aria-label="חיפוש מבזקים"
            dir="rtl"
          />
        </div>
      </header>

      {/* Unified Radar Bar (HUD): full-width frosted bar; date pill dead center in viewport */}
      {!loading && !error && articles.length > 0 && byDay.sortedKeys.length > 0 && (
        <div className="sticky top-0 z-40 relative w-full min-h-[56px] bg-[#0A0A0A]/90 backdrop-blur-md border-b border-white/5 mb-4">
          {/* Date pill: absolute so perfectly centered in viewport regardless of filter width */}
          <span
            className="absolute left-1/2 -translate-x-1/2 top-1/2 -translate-y-1/2 bg-[#1f2937] text-[#f3f4f6] text-xs font-medium leading-none px-4 py-2 rounded-lg h-9 flex items-center box-border pointer-events-none"
            aria-live="polite"
          >
            {radarLabel}
          </span>
          <div className="grid grid-cols-3 items-center max-w-3xl mx-auto w-full px-4 py-3.5 min-h-[56px]" dir="rtl">
            {/* Right (RTL col 1): Filter pill — סנן לפי מקור | logos | נקה (inside pill, to the left of logos when active) */}
            <div className="flex items-center justify-start min-h-9">
              <div className="flex items-center gap-2.5 bg-[#1a1a1e] border border-gray-800 rounded-lg pl-3 pr-3 py-2 text-zinc-300 text-xs leading-none min-h-9 box-border">
                <span className="text-[13px] font-medium text-[#d1d5db] tracking-[0.05em] shrink-0 leading-none">סנן לפי מקור</span>
                <div className="flex items-center gap-1.5 overflow-x-auto max-w-[140px] sm:max-w-[220px] scrollbar-hide py-0.5 px-0.5 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
                  {sources.map((src) => {
                    const isSelected = selectedSourceIds.has(src.key);
                    const hasSelection = selectedSourceIds.size > 0;
                    return (
                      <button
                        key={src.key}
                        type="button"
                        onClick={() => toggleSource(src.key)}
                        title={src.name}
                        className={`
                          flex-shrink-0 rounded-full p-0.5 transition-all duration-300 ease-out cursor-pointer
                          ${hasSelection
                            ? isSelected
                              ? 'scale-[1.15] opacity-100 shadow-sm z-10'
                              : 'scale-90 opacity-40 grayscale hover:opacity-80 hover:grayscale-0 hover:scale-100'
                            : 'opacity-90 hover:opacity-100'
                          }
                        `}
                        aria-pressed={isSelected}
                        aria-label={`${src.name} ${isSelected ? 'פעיל' : 'לא פעיל'}`}
                      >
                        <span className="block w-6 h-6 rounded-full overflow-hidden bg-white/5">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={FAVICON_URL(src.domain, 128)}
                            alt=""
                            className="h-full w-full object-contain"
                            width={24}
                            height={24}
                          />
                        </span>
                      </button>
                    );
                  })}
                </div>
                {selectedSourceIds.size > 0 && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="border border-[#374151] rounded-md py-[2px] px-[10px] text-[12px] text-[#9ca3af] bg-transparent hover:border-[#6b7280] hover:text-[#d1d5db] transition-colors shrink-0 -my-0.5"
                    aria-label="נקה סינון"
                  >
                    נקה
                  </button>
                )}
              </div>
            </div>
            {/* Center: empty so grid keeps date pill visually centered in content column */}
            <div className="min-h-9" aria-hidden />
            {/* Left (RTL col 3): spacer for balance */}
            <div className="min-h-9" aria-hidden />
          </div>
        </div>
      )}

      <main className="mx-auto max-w-3xl w-full px-4 pt-2 pb-6" dir="rtl">
        <div>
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
          <p className="text-sm text-red-400/90 text-right py-4">{error}</p>
        )}

        {!loading && !error && articles.length === 0 && (
          <p className="text-sm text-zinc-500 text-right py-4">אין מבזקים זמינים.</p>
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
                const isToday = dateKey === TODAY_KEY();
                return (
                  <section
                    key={dateKey}
                    id={dateKey}
                    data-date={dateKey}
                    className="date-section pt-4 first:pt-2"
                  >
                    {!isToday && (
                      <div className="w-full text-center py-6 text-xs font-medium text-[#6b7280] bg-transparent">
                        {headerLabel}
                      </div>
                    )}
                    <ul className="space-y-2">
                      {items.map((article) => {
                        const domain = getDomainForFavicon(article.source, article.url);
                        const favicon = domain ? FAVICON_URL(domain) : null;
                        return (
                          <li key={article.id}>
                            <a
                              href={article.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="group flex flex-row items-center gap-0 w-full px-5 py-3.5 bg-[#131313] hover:bg-[#1f1f1f] border border-white/5 rounded-2xl transition-all cursor-pointer"
                              dir="rtl"
                            >
                              {/* Right: source logo */}
                              {favicon ? (
                                <span className="w-6 h-6 flex-shrink-0 rounded-md overflow-hidden bg-white/5 shadow-sm">
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={favicon}
                                    alt=""
                                    className="h-full w-full object-contain"
                                    width={24}
                                    height={24}
                                  />
                                </span>
                              ) : (
                                <div className="w-6 h-6 flex-shrink-0 rounded-md bg-white/5 shadow-sm" />
                              )}
                              {/* Time next to logo */}
                              <span
                                className="text-[12px] font-normal text-[#9ca3af] shrink-0 mx-2 tabular-nums"
                                dir="ltr"
                                aria-hidden
                              >
                                {formatTime(article.published_at, article.source?.name)}
                              </span>
                              {/* Text: flex-grow */}
                              <span className="flex-1 min-w-0 text-right text-[14px] font-normal text-[#e5e7eb] leading-[1.5] truncate">
                                {article.title}
                              </span>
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
        </div>
      </main>
    </div>
  );
}
