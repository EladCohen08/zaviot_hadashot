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
          <div className="flex shrink-0 items-center gap-3">
            <Link href="/" className="block leading-none">
              <span style={{
                fontFamily: "'Heebo', sans-serif",
                fontWeight: 200,
                fontSize: 24,
                letterSpacing: '0.08em',
                color: '#d4d4d4',
              }}>
                זוויות חדשות
              </span>
            </Link>
            <div className="hidden sm:flex items-center gap-2">
              <div className="h-4 w-px bg-gray-600" />
              <span style={{
                fontFamily: "'Heebo', sans-serif",
                fontWeight: 300,
                fontSize: 13,
                color: '#8a8a8a',
                letterSpacing: '0.04em',
              }}>
                כל צד, בלי לתפוס צד.
              </span>
            </div>
          </div>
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
