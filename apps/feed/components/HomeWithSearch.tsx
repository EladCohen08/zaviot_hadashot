'use client';

import { StoriesGrid } from './StoriesGrid';
import { AppHeader } from './AppHeader';
import { useState } from 'react';

export function HomeWithSearch() {
  const [query, setQuery] = useState('');
  return (
    <div className="min-h-screen">
      <AppHeader
        searchValue={query}
        onSearchChange={setQuery}
      />
      <main className="mx-auto max-w-7xl px-4 py-8">
        <StoriesGrid query={query} />
      </main>
    </div>
  );
}
