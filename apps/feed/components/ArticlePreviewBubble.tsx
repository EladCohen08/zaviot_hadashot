'use client';

import { useState } from 'react';
import type { Article } from '@/app/types';

const FAVICON = 'https://www.google.com/s2/favicons?domain=';

type Props = {
  article: Article;
};

export function ArticlePreviewBubble({ article }: Props) {
  const [open, setOpen] = useState(false);
  const [imageOk, setImageOk] = useState(true);
  const domain = article.source?.homepage_url
    ? new URL(article.source.homepage_url).hostname
    : '';
  const favicon = domain ? `${FAVICON}${encodeURIComponent(domain)}&sz=32` : null;
  if (!favicon || !imageOk) return null;

  return (
    <div className="relative inline-block">
      <a
        href={article.url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 rounded-full border border-surface-200 bg-white px-2.5 py-1 text-sm text-surface-700 shadow-card transition hover:border-accent/30 hover:shadow-card-hover"
        onClick={(e) => {
          // Don’t trigger parent StoryCard navigation when clicking the chip itself.
          e.stopPropagation();
        }}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
      >
        <img
          src={favicon}
          alt=""
          className="h-4 w-4 rounded-full object-contain"
          width={16}
          height={16}
          onError={() => setImageOk(false)}
        />
        <span className="font-medium text-surface-800">{article.source?.name ?? 'מקור'}</span>
      </a>
      {open && (
        <div
          className="absolute bottom-full left-0 z-20 mb-2 w-72 rounded-xl border border-surface-200 bg-white p-3 shadow-bubble"
          role="tooltip"
        >
          <p className="text-sm font-semibold text-surface-900 line-clamp-2">{article.title}</p>
          {article.description && (
            <p className="mt-1 text-xs text-surface-500 line-clamp-3">{article.description}</p>
          )}
          <p className="mt-2 text-xs text-surface-400">
            {article.published_at
              ? new Date(article.published_at).toLocaleDateString('he-IL', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                })
              : ''}
          </p>
        </div>
      )}
    </div>
  );
}
