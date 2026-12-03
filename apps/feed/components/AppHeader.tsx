'use client';
import Link from 'next/link';
import type { ReactNode } from 'react';
type AppHeaderProps = {
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;
  searchAriaLabel?: string;
  bottomSlot?: ReactNode;
};
const DEFAULT_PLACEHOLDER = 'חפש סיפור או מקור...';
const DEFAULT_ARIA = 'חיפוש סיפורים';
export function AppHeader({
  searchValue = '',
  onSearchChange,
  searchPlaceholder = DEFAULT_PLACEHOLDER,
  searchAriaLabel = DEFAULT_ARIA,
  bottomSlot,
}: AppHeaderProps) {
  const hasSearch = typeof searchValue === 'string' && typeof onSearchChange === 'function';
  return (
    <header className="sticky top-0 z-20 border-b border-gray-800/50 bg-[#121214]/90 backdrop-blur supports-[backdrop-filter]:bg-[#121214]/80">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-8">
        {/* RIGHT side: logo + tagline */}
        <div className="flex shrink-0 items-center gap-3">
          <Link href="/" className="block leading-none shrink-0">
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
        {/* LEFT side: search */}
        {hasSearch && (
          <div style={{ width: '40%' }}>
            <input
              type="search"
              placeholder={searchPlaceholder}
              className="w-full rounded-full border border-gray-700 bg-[#1E1E1E] px-4 py-2 text-sm text-[#d1d5db] shadow-inner outline-none transition placeholder:text-[#6b7280] focus:border-accent focus:bg-[#1E1E1E] focus:ring-2 focus:ring-accent/30"
              value={searchValue ?? ''}
              onChange={(e) => onSearchChange?.(e.target.value)}
              aria-label={searchAriaLabel}
              dir="rtl"
            />
          </div>
        )}
      </div>
      {bottomSlot && (
        <div className="mx-auto max-w-3xl w-full px-4 pb-2">
          {bottomSlot}
        </div>
      )}
    </header>
  );
}
