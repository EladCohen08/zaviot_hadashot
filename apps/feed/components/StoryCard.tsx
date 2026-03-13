'use client';

import { useRouter } from 'next/navigation';
import { SourceBar } from './SourceBar';
import { ArticlePreviewBubble } from './ArticlePreviewBubble';
import type { Story as StoryType } from '@/app/types';

const PLACEHOLDER_IMAGE =
  'https://images.unsplash.com/photo-1504711434969-e33886168f5c?w=800&q=80';

type Props = {
  story: StoryType;
};

export function StoryCard({ story }: Props) {
  const router = useRouter();

  // Show all articles; group by source name so one badge per outlet (e.g. 3 ynet articles → one "ynet" badge)
  const visibleArticles = story.articles ?? [];
  const firstArticle = visibleArticles[0];
  const displayTitle = story.title || firstArticle?.title || 'ללא כותרת';
  const imageUrl = firstArticle?.top_image_url || PLACEHOLDER_IMAGE;

  // One entry per distinct source name (by normalized name) for SourceBar
  const sourceCounts = (() => {
    const byName = new Map<string, { name: string; count: number; id: string }>();
    for (const a of visibleArticles) {
      const s = a.source as { id: string; name: string } | undefined;
      if (!s) continue;
      const key = (s.name ?? '').trim().toLowerCase() || s.id;
      const cur = byName.get(key);
      if (cur) cur.count += 1;
      else byName.set(key, { id: s.id, name: s.name, count: 1 });
    }
    return Array.from(byName.values());
  })();

  // One representative article per distinct source name for preview bubbles; only include sources with homepage (so we can show favicon)
  const articlesBySourceName = (() => {
    const byName = new Map<string, (typeof visibleArticles)[0]>();
    for (const a of visibleArticles) {
      const s = a.source as { id: string; name: string; homepage_url?: string } | undefined;
      if (!s || !s.homepage_url) continue;
      const key = (s.name ?? '').trim().toLowerCase() || s.id;
      if (!byName.has(key)) byName.set(key, a);
    }
    return Array.from(byName.values());
  })();

  const sourceCountLabel = sourceCounts.length ? `${sourceCounts.length} מקורות` : '';

  const handleOpen = () => {
    router.push(`/story/${story.id}`);
  };

  return (
    <article
      className="group flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-surface-200 bg-white/95 shadow-card transition hover:-translate-y-1 hover:border-accent/40 hover:shadow-card-hover"
      role="button"
      tabIndex={0}
      onClick={handleOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleOpen();
        }
      }}
    >
      {/* Image: first article's top_image or placeholder */}
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-surface-100">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={imageUrl}
          alt=""
          className="h-full w-full object-cover transition duration-500 group-hover:scale-110"
          sizes="(max-width: 768px) 100vw, 400px"
          onError={(e) => {
            (e.target as HTMLImageElement).src = PLACEHOLDER_IMAGE;
          }}
        />
      </div>

      <div className="flex flex-1 flex-col p-4">
        {/* Source count pill + title */}
        {sourceCountLabel && (
          <p className="mb-1.5 inline-block rounded-full bg-surface-200/80 px-2.5 py-0.5 text-xs font-medium text-surface-600">
            {sourceCountLabel}
          </p>
        )}
        <h2 className="text-lg font-semibold leading-snug text-surface-900">
          {displayTitle}
        </h2>

        {/* Source badges (only when source has image/homepage); one per distinct source */}
        {articlesBySourceName.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {articlesBySourceName.map((art) => (
              <ArticlePreviewBubble key={`${art.source?.id ?? art.id}-${art.id}`} article={art} />
            ))}
          </div>
        )}

        {/* Summary */}
        <div className="mt-3 rounded-xl bg-surface-50/80 p-3">
          {story.summary ? (
            <p className="text-sm leading-relaxed text-surface-700">
              {story.summary}
            </p>
          ) : (
            <p className="text-sm italic text-surface-400">
              Generating summary...
            </p>
          )}
        </div>

        {/* Source distribution bar */}
        {sourceCounts.length > 0 && (
          <div className="mt-3">
            <SourceBar sources={sourceCounts} />
          </div>
        )}
      </div>
    </article>
  );
}

