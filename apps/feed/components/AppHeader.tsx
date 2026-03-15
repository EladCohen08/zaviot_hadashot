'use client';

import { useState, useRef, useEffect } from 'react';
import Link from 'next/link';

type AppHeaderProps = {
  searchValue: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder?: string;
  searchAriaLabel?: string;
  expandableSearch?: boolean;
};

const DEFAULT_PLACEHOLDER = 'חפש סיפור או מקור...';
const DEFAULT_ARIA = 'חיפוש סיפורים';

function SearchIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.35-4.35" />
    </svg>
  );
}

export function AppHeader({
  searchValue,
  onSearchChange,
  searchPlaceholder = DEFAULT_PLACEHOLDER,
  searchAriaLabel = DEFAULT_ARIA,
  expandableSearch = false,
}: AppHeaderProps) {
  const [expanded, setExpanded] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const showExpanded = expanded || searchValue.length > 0;

  useEffect(() => {
    if (showExpanded && inputRef.current) {
      inputRef.current.focus();
    }
  }, [showExpanded]);

  const handleBlur = () => {
    if (!searchValue.trim()) setExpanded(false);
  };

  const searchInput = (embedded?: boolean) => (
    <input
      ref={inputRef}
      type="search"
      placeholder={searchPlaceholder}
      className={`text-[14px] text-[#d1d5db] outline-none transition placeholder:text-[#6b7280] w-full min-w-0 ${
        embedded
          ? 'bg-transparent border-0 px-0 py-1.5 focus:ring-0'
          : 'rounded-full border border-gray-700 bg-[#1E1E1E] px-4 py-2 shadow-inner focus:border-accent focus:bg-[#1E1E1E] focus:ring-2 focus:ring-accent/30'
      }`}
      value={searchValue}
      onChange={(e) => onSearchChange(e.target.value)}
      onBlur={handleBlur}
      aria-label={searchAriaLabel}
    />
  );

  const searchArea = expandableSearch ? (
    <div
      className="flex items-center overflow-hidden rounded-full border border-gray-700 bg-[#1E1E1E]"
      style={{
        width: showExpanded ? 320 : 40,
        transition: 'width 0.3s ease',
      }}
    >
      {showExpanded ? (
        <div className="flex-1 min-w-0 pl-3 pr-4 py-1">
          {searchInput(true)}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="flex items-center justify-center w-10 h-10 shrink-0 text-[#d1d5db] hover:bg-[#252528] transition-colors rounded-full"
          aria-label={searchAriaLabel}
        >
          <SearchIcon />
        </button>
      )}
    </div>
  ) : (
    <div className="flex min-w-0 max-w-md flex-1 items-center justify-end">
      {searchInput(false)}
    </div>
  );

  return (
    <header className="sticky top-0 z-10 border-b border-gray-800/50 bg-[#121214]/90 backdrop-blur supports-[backdrop-filter]:bg-[#121214]/80">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4">
        <div className="flex shrink-0 items-center gap-3">
          <Link href="/" className="block leading-none">
            <span
              style={{
                fontFamily: "'Heebo', sans-serif",
                fontWeight: 200,
                fontSize: 24,
                letterSpacing: '0.08em',
                color: '#d4d4d4',
              }}
            >
              זוויות חדשות
            </span>
          </Link>
          <div className="hidden sm:flex items-center gap-2">
            <div className="h-4 w-px bg-gray-600" />
            <span
              style={{
                fontFamily: "'Heebo', sans-serif",
                fontWeight: 300,
                fontSize: 13,
                color: '#8a8a8a',
                letterSpacing: '0.04em',
              }}
            >
              כל צד, בלי לתפוס צד.
            </span>
          </div>
        </div>
        <div className={`flex items-center min-w-0 ${expandableSearch ? 'flex-1 justify-end' : 'flex-1 max-w-md justify-end'}`}>
          {searchArea}
        </div>
      </div>
    </header>
  );
}
