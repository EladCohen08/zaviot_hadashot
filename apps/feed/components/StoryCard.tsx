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

  const storyTime = story.firstArticleAt ?? story.lastActivityAt ?? story.updatedAt ?? story.createdAt;
  const relativeTime = storyTime ? relativeTimeHe(storyTime) : '';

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
  const summaryPreview = summaryLines[0] ?? '';

  const isHero = variant === 'hero';
  const isCompact = variant === 'compact';

  const rootClassName = isCompact
    ? 'group flex flex-row items-center gap-4 bg-transparent border-none shadow-none hover:bg-white/5 p-2 rounded-xl cursor-pointer transition-colors duration-200'
    : `group relative flex cursor-pointer overflow-hidden rounded-2xl border border-white/5 hover:border-white/15 transition-all duration-300 ${
        isHero ? 'h-72 md:h-80' : 'h-64 md:h-72'
      }`;

  const imageWrapperClass = isCompact
    ? 'relative w-24 h-24 rounded-xl overflow-hidden shrink-0'
    : 'absolute inset-0 w-full h-full';

  const headingClassName = isHero
    ? 'text-2xl md:text-3xl font-bold text-[#f3f4f6] leading-tight line-clamp-3'
    : isCompact
      ? 'text-[14px] font-normal text-[#e5e7eb] leading-[1.5] line-clamp-2'
      : 'text-[16px] font-medium text-[#f3f4f6] leading-[1.4] line-clamp-2';

  const showSummaryPreview = !isCompact && !!summaryPreview;

  const metaRow = (
    <div className="flex flex-wrap items-center gap-2 justify-end">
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
            className={`rounded-full bg-[#1f2937] border border-[#374151] flex items-center justify-center text-[10px] font-semibold text-[#9ca3af] flex-shrink-0 group-hover:opacity-100 transition-opacity ${counterValue >= 10 ? 'w-6 h-6' : 'w-5 h-5'}`}
            aria-label={`${sourceCount} מקורות`}
          >
            +{counterValue}
          </div>
        )}
      </div>
      {relativeTime && (
        <span className="text-[12px] font-normal text-[#9ca3af] tabular-nums">
          {relativeTime}
        </span>
      )}
    </div>
  );

  if (isCompact) {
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
        <div className={imageWrapperClass}>
          {primaryImageUrl && !imgError ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={primaryImageUrl}
              alt=""
              className="w-full h-full object-cover transition duration-500 group-hover:scale-105"
              sizes="96px"
              onError={() => setImgError(true)}
            />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-[#2A2A2A] via-[#1a1a1c] to-[#0a0a0c]" />
          )}
        </div>
        <div className="flex-1 flex flex-col items-end text-right">
          <h2 className={headingClassName}>{aiHeadline}</h2>
          <div className="mt-2">{metaRow}</div>
        </div>
      </article>
    );
  }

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
      {/* Background image */}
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

      {/* Gradient overlay for readability */}
      <div
        className="absolute inset-0 bg-gradient-to-t from-black via-black/80 to-transparent pointer-events-none"
        aria-hidden
      />

      {/* Text + meta on image */}
      <div className="absolute inset-x-0 bottom-0 p-4 pt-16 flex flex-col gap-3 text-right">
        <h2 className={headingClassName}>{aiHeadline}</h2>
        {showSummaryPreview && (
          <p className="text-[14px] font-light text-[#9ca3af] leading-[1.6] line-clamp-2">
            {summaryPreview}
          </p>
        )}
        <div className="mt-1">{metaRow}</div>
      </div>
    </article>
  );
}
