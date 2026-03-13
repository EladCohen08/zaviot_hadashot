'use client';

import Link from 'next/link';
import { StoriesGrid } from './StoriesGrid';
import { useState } from 'react';

export function HomeWithSearch() {
  const [query, setQuery] = useState('');

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 border-b border-gray-800/50 bg-[#121214]/90 backdrop-blur supports-[backdrop-filter]:bg-[#121214]/80">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4">
          {/* Zaviot + tagline first (in RTL appears on the right) */}
          <div className="flex shrink-0 items-baseline gap-3">
            <Link href="/" className="flex items-baseline gap-2">
              <span className="text-xl font-extrabold tracking-tight text-white">
                Zaviot
              </span>
              <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs font-medium text-gray-100 border border-white/10">
                News
              </span>
            </Link>
            <span className="hidden text-sm text-gray-400 sm:inline">
              זוויות חדשות - כל צד, בלי לתפוס צד.
            </span>
          </div>
          {/* Search to the left of Zaviot (in RTL this appears on the left edge) */}
          <div className="flex min-w-0 max-w-md flex-1 items-center justify-end">
            <input
              type="search"
              placeholder="חפש לפי כותרת סיפור או מקור (לדוגמה: ״חמאס״, ״ynet״)..."
              className="w-full rounded-full border border-gray-700 bg-[#1E1E1E] px-4 py-2 text-sm text-gray-100 shadow-inner outline-none transition focus:border-accent focus:bg-[#1E1E1E] focus:ring-2 focus:ring-accent/30 placeholder:text-gray-500"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="חיפוש סיפורים"
            />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-8">
        <StoriesGrid query={query} />
      </main>
    </div>
  );
}
