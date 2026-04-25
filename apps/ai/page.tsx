'use client';

import { useEffect, useState, useMemo, useCallback } from 'react';
import type { Article } from '@/app/types';
import { AppHeader } from '@/components/AppHeader';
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

  useEffect(() => {
    if (byDay.sortedKeys.length > 0 && !activeDateKey) setActiveDateKey(byDay.sortedKeys[0]);
  }, [byDay.sortedKeys, activeDateKey]);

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

  const todayKey = TODAY_KEY();
  const yesterdayDate = new Date();
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterdayKey = yesterdayDate.toLocaleDateString('en-CA', { timeZone: TZ });
  const pillLabel =
    activeDateKey === todayKey
      ? 'היום'
      : activeDateKey === yesterdayKey
        ? 'אתמול'
        : radarLabel;

  return (
    <div className="min-h-screen bg-[#0A0A0A]" dir="rtl">
      <AppHeader
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="חפש מבזק או מקור..."
        searchAriaLabel="חיפוש מבזקים"
        expandableSearch
      />

      {!loading && !error && articles.length > 0 && byDay.sortedKeys.length > 0 && (
        <div className="mx-auto max-w-3xl w-full px-4 pt-3 pb-2">
          <div
            style={{
              position: 'sticky',
              top: 72,
              zIndex: 20,
              border: '1px solid #1f2937',
              borderRadius: 12,
              padding: '8px 16px',
              background: 'rgba(13,13,15,0.85)',
              backdropFilter: 'blur(8px)',
              direction: 'ltr',
              display: 'grid',
              gridTemplateColumns: '1fr auto 1fr',
              alignItems: 'center',
              gap: 16,
            }}
          >
            {/* Column 1 (leftmost on screen = סנן לפי מקור) */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                justifySelf: 'start',
                direction: 'rtl',
                background: '#1a1a1e',
                border: '1px solid #374151',
                borderRadius: 999,
                padding: '4px 12px',
              }}
            >
              <span style={{ fontSize: 13, fontWeight: 500, color: '#d1d5db', whiteSpace: 'nowrap' }}>
                סנן לפי מקור
              </span>
              <div
                style={{
                  display: 'flex',
                  gap: 8,
                  overflowX: 'auto',
                  maxWidth: 160,
                  scrollbarWidth: 'none',
                  WebkitOverflowScrolling: 'touch',
                } as React.CSSProperties}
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
                      style={{
                        flexShrink: 0,
                        borderRadius: '50%',
                        padding: 2,
                        cursor: 'pointer',
                        background: 'none',
                        border: 'none',
                        opacity: hasSelection ? (isSelected ? 1 : 0.4) : 0.9,
                        transform: hasSelection ? (isSelected ? 'scale(1.15)' : 'scale(0.9)') : 'scale(1)',
                        transition: 'all 0.3s ease',
                      }}
                      aria-pressed={isSelected}
                      aria-label={src.name}
                    >
                      <span style={{ display: 'block', width: 24, height: 24, borderRadius: '50%', overflow: 'hidden' }}>
                        <img src={FAVICON_URL(src.domain, 128)} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} width={24} height={24} />
                      </span>
                    </button>
                  );
                })}
              </div>
              {selectedSourceIds.size > 0 && (
                <button
                  type="button"
                  onClick={clearFilters}
                  style={{
                    border: '1px solid #374151',
                    borderRadius: 6,
                    padding: '2px 10px',
                    fontSize: 12,
                    color: '#9ca3af',
                    background: 'transparent',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  נקה
                </button>
              )}
            </div>

            {/* Column 2 (center = כל המבזקים) */}
            <h1 style={{ fontSize: 13, fontWeight: 500, color: '#d1d5db', letterSpacing: '0.05em', textAlign: 'center', whiteSpace: 'nowrap', direction: 'rtl' }}>
              כל המבזקים
            </h1>

            {/* Column 3 (rightmost on screen = היום/אתמול pill) */}
            <span
              style={{
                justifySelf: 'end',
                fontSize: 12,
                fontWeight: 500,
                color: '#f3f4f6',
                background: '#1f2937',
                borderRadius: 8,
                padding: '6px 16px',
                whiteSpace: 'nowrap',
                direction: 'rtl',
              }}
              aria-live="polite"
            >
              {pillLabel}
            </span>
          </div>
        </div>
      )}

      {(!articles.length || loading || error) && (
        <div className="mx-auto max-w-3xl w-full px-4 pt-4">
          <h1 className="text-[13px] font-medium text-[#d1d5db] tracking-[0.05em] text-right mb-4">כל המבזקים</h1>
        </div>
      )}

      <main className="mx-auto max-w-3xl w-full px-4 pt-2 pb-6" dir="rtl">
        <div>
          {loading && (
            <div className="space-y-3">
              {[1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="h-12 rounded-md bg-white/5 animate-pulse" aria-hidden />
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
                <div
                  className="rounded-xl overflow-hidden"
                  style={{ border: '1px solid #1f2937', padding: '0 16px', background: '#0d0d0f' }}
                >
                  {(() => {
                    let rowIndex = 0;
                    const totalRows = filtered.length;
                    return byDay.sortedKeys.map((dateKey) => {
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
                          <ul className="space-y-0">
                            {items.map((article) => {
                              const isLast = rowIndex === totalRows - 1;
                              rowIndex++;
                              const domain = getDomainForFavicon(article.source, article.url);
                              const favicon = domain ? FAVICON_URL(domain) : null;
                              return (
                                <li key={article.id}>
                                  <a
                                    href={article.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={`group flex flex-row items-center gap-3 w-full cursor-pointer transition-colors hover:opacity-90 ${!isLast ? 'border-b border-[#1a1a1e]' : ''}`}
                                    style={{ padding: '10px 0' }}
                                    dir="rtl"
                                  >
                                    <span
                                      className="shrink-0 tabular-nums"
                                      style={{ fontSize: 12, color: '#4b5563', fontFamily: 'Heebo' }}
                                      dir="ltr"
                                      aria-hidden
                                    >
                                      {formatTime(article.published_at, article.source?.name)}
                                    </span>
                                    <span
                                      className="flex-1 min-w-0 text-right truncate leading-[1.5]"
                                      style={{ fontSize: 14, color: '#e5e7eb', fontWeight: 400, fontFamily: 'Heebo' }}
                                    >
                                      {article.title}
                                    </span>
                                    {favicon ? (
                                      <span className="w-6 h-6 flex-shrink-0 overflow-hidden">
                                        <img src={favicon} alt="" className="h-full w-full object-contain" width={24} height={24} />
                                      </span>
                                    ) : (
                                      <div className="w-6 h-6 flex-shrink-0" />
                                    )}
                                  </a>
                                </li>
                              );
                            })}
                          </ul>
                        </section>
                      );
                    });
                  })()}
                </div>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
