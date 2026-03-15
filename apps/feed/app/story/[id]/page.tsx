import Link from 'next/link';
import Image from 'next/image';
import { notFound } from 'next/navigation';
import { prisma } from '@zaviot/db';
import type { Story as PrismaStory, Article as PrismaArticle, Source as PrismaSource } from '@zaviot/db';
import { getDomainForFavicon } from '@/lib/source-domains';

type StoryWithArticles = PrismaStory & {
  articles: (PrismaArticle & { source: PrismaSource })[];
};

function truncateWords(text: string, limit: number) {
  const words = text.trim().split(/\s+/);
  if (words.length <= limit) return text.trim();
  return `${words.slice(0, limit).join(' ')}…`;
}

function distinctSourceCount(articles: (PrismaArticle & { source: PrismaSource })[]) {
  const ids = new Set(
    articles
      .filter((a) => a.source?.name !== 'Google News')
      .map((a) => a.source?.id ?? a.source?.name ?? '')
      .filter(Boolean)
  );
  return ids.size;
}

async function getStory(id: string): Promise<StoryWithArticles | null> {
  const story = await prisma.story.findUnique({
    where: { id },
    include: {
      articles: {
        include: {
          source: true,
        },
        orderBy: { published_at: 'desc' },
      },
    },
  });
  if (!story) return null;
  const filteredArticles = story.articles.filter(
    (a) => a.source?.name !== 'Google News'
  );

  const dedupedBySource = Array.from(
    filteredArticles.reduce(
      (map, article) => {
        const sourceId = article.source?.id;
        if (!sourceId) return map;
        if (!map.has(sourceId)) {
          map.set(sourceId, article);
        }
        return map;
      },
      new Map<string, (PrismaArticle & { source: PrismaSource })>()
    ).values()
  );

  if (dedupedBySource.length === 0) return null;
  return {
    ...story,
    articles: dedupedBySource,
  };
}

export async function generateMetadata({ params }: { params: { id: string } }) {
  const story = await getStory(params.id);
  if (!story) return { title: 'זוויות' };
  return { title: `${story.title} | זוויות` };
}

export default async function StoryPage({ params }: { params: { id: string } }) {
  const story = await getStory(params.id);
  if (!story) return notFound();
  if (story.articles.length === 0) return notFound();

  const primary =
    story.articles.find((a) => a.top_image_url) ?? story.articles[0];
  const rawHero = primary?.top_image_url ?? '';
  const heroImage = rawHero
    ? rawHero
        .replace(/width=\d+&height=\d+/, 'width=1200&height=630')
        .replace('q_auto,w_300', 'q_auto,w_1200')
        .replace('w_300', 'w_1200')
    : 'https://images.unsplash.com/photo-1504711434969-e33886168f5c?w=1600&q=85&auto=format&fit=crop';
  const sourceCount = distinctSourceCount(story.articles);
  const firstArticleAt = (() => {
    const dates = story.articles
      .map((a) => (a.published_at ? new Date(a.published_at).getTime() : NaN))
      .filter((t) => !Number.isNaN(t));
    return dates.length > 0 ? new Date(Math.min(...dates)) : new Date(story.createdAt);
  })();

  return (
    <div className="min-h-screen bg-[#121212] text-gray-100">
      <div className="mx-auto max-w-7xl px-4 py-6">
        <header className="mb-6 flex items-center justify-between gap-4 border-b border-gray-800 pb-4">
          <Link href="/" className="block leading-none bg-transparent border-0 p-0">
            <Image
              src="/transparent2.png"
              alt="Zaviot"
              width={120}
              height={36}
              className="object-contain"
              style={{ height: 36, width: 'auto' }}
              unoptimized
            />
          </Link>
          <Link
            href="/"
            className="text-sm text-gray-400 hover:text-gray-200 transition"
          >
            ← חזרה לפיד
          </Link>
        </header>

        <main className="grid gap-6 md:grid-cols-[2fr,1.4fr] items-start">
          <section className="overflow-hidden rounded-3xl border border-gray-800 bg-[#1E1E1E] shadow-xl">
            <div className="relative aspect-[16/7] w-full overflow-hidden bg-surface-100">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={heroImage}
                alt=""
                className="h-full w-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent" />
              <div className="absolute bottom-0 right-0 p-6 text-right text-white">
                <p className="mb-2 text-xs uppercase tracking-[0.2em] text-white/70">
                  זווית סיפור
                </p>
                <h1 className="text-2xl font-semibold leading-tight md:text-3xl">
                  {story.title || primary.title}
                </h1>
                <p className="mt-2 text-xs text-white/70">
                  {firstArticleAt.toLocaleString('he-IL', {
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </p>
              </div>
            </div>

            <div className="space-y-6 p-6">
              <section>
                <h2 className="mb-3 text-sm font-semibold text-gray-200">
                  סיכום הסיפור
                </h2>
                {story.summary ? (
                  <div
                    dir="rtl"
                    className="rounded-xl border border-gray-800 bg-[#222222] p-6 shadow-lg"
                  >
                    {(() => {
                      const lines = story.summary
                        .split('\n')
                        .map((line) => line.trim())
                        .filter((line) => line.length > 0);

                      if (lines.length === 0) {
                        return (
                          <p className="text-sm italic text-gray-400">
                            Generating summary...
                          </p>
                        );
                      }

                      return (
                        <ul className="m-0 flex list-none flex-col gap-4 p-0">
                          {lines.map((line, idx) => {
                            const clean =
                              line.startsWith('• ')
                                ? line.slice(2).trim()
                                : line.replace(/^•+/, '').trim();
                            return (
                              <li
                                key={idx}
                                className="flex gap-3 text-base leading-relaxed text-gray-300"
                              >
                                <span className="mt-1.5 text-sm text-gray-500">
                                  •
                                </span>
                                <p>{clean}</p>
                              </li>
                            );
                          })}
                        </ul>
                      );
                    })()}
                  </div>
                ) : (
                  <div className="rounded-xl border border-gray-800 bg-[#1A1A1A] p-4">
                    <p className="text-sm italic text-gray-400">
                      Generating summary...
                    </p>
                  </div>
                )}
              </section>
            </div>
          </section>

          <section className="space-y-3 rounded-3xl border border-gray-800 bg-[#181818] p-5 shadow-xl">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold text-gray-200">
                מקורות המסקרים את הסיפור
              </h2>
              <span className="text-xs text-gray-500">
                {sourceCount} מקורות
              </span>
            </div>
            <div className="space-y-3">
              {story.articles.map((article) => {
                const domain = getDomainForFavicon(article.source, article.url);
                const favicon = domain
                  ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32`
                  : null;
                return (
                  <a
                    key={article.id}
                    href={article.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-start gap-3 rounded-2xl border border-gray-800 bg-[#1E1E1E] p-4 text-right transition hover:border-accent/60 hover:bg-[#242424] hover:shadow-card-hover"
                  >
                    {favicon && (
                      <img
                        src={favicon}
                        alt=""
                        className="mt-0.5 h-6 w-6 shrink-0 rounded-full bg-white object-contain"
                        width={24}
                        height={24}
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex items-center justify-between gap-2 text-xs text-gray-400">
                        <span className="font-medium text-gray-200">
                          {article.source?.name ?? 'מקור'}
                        </span>
                        {article.published_at && (
                          <span>
                            {new Date(
                              article.published_at as unknown as string
                            ).toLocaleString('he-IL', {
                              day: 'numeric',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-semibold text-gray-50">
                        {article.title}
                      </p>
                      {article.description && (
                        <p className="mt-1 line-clamp-2 text-sm text-gray-400">
                          {truncateWords(article.description, 20)}
                        </p>
                      )}
                    </div>
                  </a>
                );
              })}
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}

