'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Story as StoryType } from '@/app/types';
import { getDomainForFavicon } from '@/lib/source-domains';
import { relativeTimeHe } from '@/lib/relative-time';

type Props = {
  story: StoryType;
  variant?: 'hero' | 'standard' | 'compact';
};

const MAX_VISIBLE_LOGOS = 3;
const LOGOS_BEFORE_COUNTER = 2;

export function StoryCard({ story, variant = 'standard' }: Props) {
  const router = useRouter();

  const visibleArticles = story.articles ?? [];
  const firstArticle = visibleArticles[0];
  const aiHeadline = story.title || firstArticle?.title || 'ללא כותרת';

  const [imgError, setImgError] = useState(false);

  const primaryImageUrl = (() => {
    const withImage = visibleArticles.find(
      (article) =>
        article.top_image_url && article.top_image_url.trim().length > 0
    );
    if (!withImage?.top_image_url) return null;
    return withImage.top_image_url
      .replace(/width=\d+&height=\d+/, 'width=1200&height=630')
      .replace('q_auto,w_300', 'q_auto,w_1200')
      .replace('w_300', 'w_1200');
  })();

  const uniqueSourceDomains = (() => {
    const seen = new Set<string>();
    const ordered: string[] = [];
    for (const article of visibleArticles) {
      const sourceKey = (article.source as { id?: string })?.id ?? (article.source as { name?: string })?.name ?? '';
      if (!sourceKey || seen.has(sourceKey)) continue;
      seen.add(sourceKey);
      const domain = getDomainForFavicon(article.source, article.url);
      if (domain) ordered.push(domain);
    }
    return ordered;
  })();

  const lastUpdated = story.lastActivityAt ?? story.updatedAt ?? story.createdAt;
  const relativeTime = lastUpdated ? relativeTimeHe(lastUpdated) : '';

  const handleOpen = () => {
    router.push(`/story/${story.id}`);
  };

  const buildFaviconUrl = (domain: string) =>
    `https://www.google.com/s2/favicons?domain=${domain}&sz=128`;

  const sourceCount = uniqueSourceDomains.length;
  const showCounter = sourceCount > MAX_VISIBLE_LOGOS;
  const domainsToShow = showCounter
    ? uniqueSourceDomains.slice(0, LOGOS_BEFORE_COUNTER)
    : uniqueSourceDomains.slice(0, MAX_VISIBLE_LOGOS);
  const counterValue = showCounter ? sourceCount - LOGOS_BEFORE_COUNTER : 0;

  const summaryLines =
    (story.summary ?? '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 3) || [];

  const isHero = variant === 'hero';
  const isCompact = variant === 'compact';

  const rootClassName = isCompact
    ? 'group flex flex-row items-center gap-4 bg-transparent border-none shadow-none hover:bg-white/5 p-2 rounded-xl cursor-pointer transition-colors duration-200'
    : 'group relative flex flex-col cursor-pointer overflow-hidden rounded-2xl bg-gradient-to-b from-[#151515] to-[#050507] border border-white/5 hover:border-white/15 transition-all duration-300';

  const imageWrapperClass = isCompact
    ? 'relative w-24 h-24 rounded-xl overflow-hidden shrink-0'
    : isHero
      ? 'relative w-full aspect-[21/9] md:h-72 overflow-hidden'
      : 'relative w-full aspect-[16/9] h-48 overflow-hidden';

  const headingClassName = isHero
    ? 'text-2xl md:text-3xl font-bold text-white leading-tight line-clamp-3'
    : isCompact
      ? 'text-sm font-medium text-white leading-snug line-clamp-2'
      : 'text-lg font-bold text-white leading-tight line-clamp-2';

  const showSummary = !isCompact && summaryLines.length > 0;

  const metaRow = (
    <div className="mt-2 flex flex-wrap items-center gap-2 justify-end">
      <div className="flex items-center shrink-0 [&>div+div]:-ms-2" dir="rtl">
        {domainsToShow.map((domain) => (
          <div
            key={domain}
            className="relative rounded-full border border-white/15 bg-black/80 overflow-hidden opacity-80 group-hover:opacity-100 transition-opacity w-6 h-6 flex-shrink-0"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={buildFaviconUrl(domain)}
              alt=""
              className="w-full h-full object-contain"
            />
          </div>
        ))}
        {showCounter && (
          <div
            className="w-6 h-6 rounded-full border border-white/15 bg-black/70 flex items-center justify-center text-[10px] font-medium text-white opacity-80 group-hover:opacity-100 transition-opacity flex-shrink-0"
            aria-label={`${sourceCount} מקורות`}
          >
            +{counterValue}
          </div>
        )}
      </div>
      {relativeTime && (
        <span className="text-gray-400 text-xs tabular-nums">
          {relativeTime}
        </span>
      )}
    </div>
  );

  const sourcesBadge =
    sourceCount > 1 ? (
      <span className="text-[10px] text-gray-400 bg-white/5 border border-white/10 px-2 py-0.5 rounded-full w-fit mb-2">
        סוכם מ-{sourceCount} מקורות
      </span>
    ) : null;

  return (
    <article
      className={rootClassName}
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
      {/* Image */}
      <div className={imageWrapperClass}>
        {primaryImageUrl && !imgError ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={primaryImageUrl}
            alt=""
            className="w-full h-full object-cover transition duration-500 group-hover:scale-105"
            sizes={
              isHero
                ? '(max-width: 768px) 100vw, 66vw'
                : '(max-width: 768px) 100vw, 33vw'
            }
            onError={() => setImgError(true)}
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-[#2A2A2A] via-[#1a1a1c] to-[#0a0a0c]" />
        )}
      </div>

      {/* Text content */}
      <div
        className={
          isCompact
            ? 'flex-1 flex flex-col items-end text-right'
            : 'flex flex-1 flex-col justify-between p-4 pt-5 gap-3 text-right'
        }
      >
        <div className={isCompact ? 'flex flex-col items-end' : 'flex flex-col'}>
          {sourcesBadge}
          <h2 className={headingClassName}>{aiHeadline}</h2>
          {showSummary && (
            <ul className="mt-3 space-y-1 text-sm text-gray-200">
              {summaryLines.map((line, idx) => (
                <li key={idx} className="flex gap-2 justify-end">
                  <span className="mt-[6px] h-[2px] w-4 rounded-full bg-gray-500" />
                  <span className="flex-1">{line}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        {metaRow}
      </div>
    </article>
  );
}
