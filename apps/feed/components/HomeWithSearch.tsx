'use client';

import Link from 'next/link';
import { StoriesGrid } from './StoriesGrid';
import { useState } from 'react';

export function HomeWithSearch() {
  const [query, setQuery] = useState('');

  return (
    <div className="min-h-screen bg-surface-50">
      <header className="sticky top-0 z-10 border-b border-surface-200 bg-white/95 backdrop-blur supports-[backdrop-filter]:bg-white/80">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4">
          {/* Zaviot + tagline first (in RTL appears on the right) */}
          <div className="flex shrink-0 items-baseline gap-3">
            <Link href="/" className="flex items-baseline gap-2">
              <span className="text-xl font-extrabold tracking-tight text-surface-900">
                Zaviot
              </span>
              <span className="rounded-full bg-surface-900 px-2 py-0.5 text-xs font-medium text-white">
                News
              </span>
            </Link>
            <span className="hidden text-sm text-surface-500 sm:inline">
              זוויות חדשות - כל צד, בלי לתפוס צד.
            </span>
          </div>
          {/* Search to the left of Zaviot (in RTL this appears on the left edge) */}
          <div className="flex min-w-0 max-w-md flex-1 items-center justify-end">
            <span className="ml-2 text-surface-400" aria-hidden>⌘K</span>
            <input
              type="search"
              placeholder="חפש לפי כותרת סיפור או מקור (לדוגמה: ״חמאס״, ״ynet״)..."
              className="w-full rounded-full border border-surface-200 bg-surface-50 px-4 py-2 pl-9 text-sm text-surface-900 shadow-inner outline-none transition focus:border-accent focus:bg-white focus:ring-2 focus:ring-accent/20"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="חיפוש סיפורים"
            />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8">
        <StoriesGrid query={query} />
      </main>
    </div>
  );
}
