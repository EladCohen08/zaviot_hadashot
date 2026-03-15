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

  const Shell = ({ children, filterPill }: { children: ReactNode; filterPill: ReactNode }) => (
    <section
      className="max-w-3xl mx-auto w-full px-4 overflow-hidden"
      dir="rtl"
    >
      <div
        className="rounded-xl overflow-hidden"
        style={{ border: '1px solid #1f2937', background: '#0d0d0f', padding: '16px' }}
      >
        <div
          className="flex justify-between items-center gap-3"
          style={{ borderBottom: '1px solid #1f2937', marginBottom: 4, paddingBottom: 8 }}
        >
          <div className="flex items-center gap-2 shrink-0">
            <div className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
            <h2 className="text-[13px] font-medium text-[#d1d5db] tracking-[0.05em]">
              מבזקים
            </h2>
          </div>
          {filterPill}
        </div>
        <div>
          {children}
        </div>
        <div
          className="text-center"
          style={{ paddingTop: 12, borderTop: '1px solid #1a1a1e', marginTop: 8 }}
          dir="rtl"
        >
          <Link
            href="/mivzakim"
            className="text-[13px] font-medium text-[#9ca3af] tracking-[0.03em] hover:text-[#d1d5db] transition-colors"
          >
            <span aria-hidden>←</span> לכל המבזקים
          </Link>
        </div>
      </div>
    </section>
  );

  if (loading && flashes.length === 0) {
    return (
      <Shell filterPill={<div />}>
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
      <Shell filterPill={<div />}>
        <p className="text-sm text-red-400/90 text-right">שגיאה בטעינת המבזקים</p>
      </Shell>
    );
  }

  if (!flashes.length) {
    return (
      <Shell filterPill={<div />}>
        <p className="text-sm text-zinc-500 text-right">אין מבזקים זמינים כרגע.</p>
      </Shell>
    );
  }

  const filterPill = (
    <div className="flex items-center gap-2 bg-[#1a1a1e] border border-gray-800 rounded-full shrink-0" dir="rtl" style={{ padding: '4px 12px' }}>
      <span className="text-[13px] font-medium text-[#d1d5db] tracking-[0.05em] shrink-0">סינון לפי מקור</span>
      <div
        className="flex overflow-x-auto shrink-0 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none]"
        style={{ gap: 8, maxWidth: 200, scrollbarWidth: 'none', WebkitOverflowScrolling: 'touch' }}
      >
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
                  src={buildFaviconUrl(src.domain, 128)}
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
      {/* Clear button (far left of pill) */}
      {selectedSourceIds.size > 0 && (
        <button
          type="button"
          onClick={clearFilters}
          className="border border-[#374151] rounded-md py-[2px] px-[10px] text-[12px] text-[#9ca3af] bg-transparent hover:border-[#6b7280] hover:text-[#d1d5db] transition-colors shrink-0"
          aria-label="נקה סינון"
        >
          נקה
        </button>
      )}
    </div>
  );

  const totalRows = filteredFlashes.length;
  let rowIndex = 0;

  return (
    <Shell filterPill={filterPill}>
      <div className="relative" dir="rtl">
        <div className="max-h-[350px] overflow-y-auto ps-1 scrollbar-thin scrollbar-track-transparent scrollbar-thumb-zinc-700/80 scrollbar-hide [&::-webkit-scrollbar]:hidden [-ms-overflow-style:'none'] [scrollbar-width:'none']">
          {filteredFlashes.length === 0 && selectedSourceIds.size > 0 ? (
            <p className="text-sm text-zinc-500 text-right py-4">
              אין מבזקים למקורות שנבחרו.
            </p>
          ) : (
          byDay.sortedKeys.map((dateKey) => {
            const items = byDay.map.get(dateKey) ?? [];
            return (
              <section key={dateKey}>
                <div className="space-y-0" dir="rtl">
                  {items.map((article) => {
                    const isFirst = rowIndex === 0;
                    const isLast = rowIndex === totalRows - 1;
                    rowIndex++;
                    const time = formatTime(article.published_at);
                    const domain = getDomainForFavicon(article.source, article.url);
                    const favicon = domain ? buildFaviconUrl(domain, 64) : null;

                    return (
                      <a
                        key={article.id}
                        href={article.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`group flex flex-row items-center gap-3 w-full cursor-pointer py-2.5 transition-colors hover:opacity-90 ${!isLast ? 'border-b border-[#1a1a1e]' : ''}`}
                        style={{ padding: '10px 0' }}
                        dir="rtl"
                      >
                        {/* Right (RTL start): timestamp */}
                        <span
                          className="shrink-0 tabular-nums"
                          style={{ fontSize: 12, color: '#4b5563', fontFamily: 'Heebo' }}
                          dir="ltr"
                          aria-hidden
                        >
                          {time}
                        </span>
                        {/* Center: title */}
                        <p
                          className="flex-1 min-w-0 text-right line-clamp-2 leading-[1.5]"
                          style={{ fontSize: 14, color: '#e5e7eb', fontWeight: 400, fontFamily: 'Heebo' }}
                        >
                          {article.title}
                        </p>
                        {/* Left (RTL end): source favicon */}
                        {favicon ? (
                          <span className="w-5 h-5 flex-shrink-0 overflow-hidden">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={favicon}
                              alt=""
                              className="h-full w-full object-contain"
                              width={20}
                              height={20}
                            />
                          </span>
                        ) : (
                          <div className="w-5 h-5 flex-shrink-0" />
                        )}
                      </a>
                    );
                  })}
                </div>
              </section>
            );
          })
          )}
        </div>
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#0A0A0A]/95 via-[#0A0A0A]/40 to-transparent" />
      </div>
    </Shell>
  );
}
