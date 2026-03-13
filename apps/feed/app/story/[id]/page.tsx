import Link from 'next/link';
import { notFound } from 'next/navigation';
import { prisma } from '@zaviot/db';
import type { Story as PrismaStory, Article as PrismaArticle, Source as PrismaSource } from '@zaviot/db';

type StoryWithArticles = PrismaStory & {
  articles: (PrismaArticle & { source: PrismaSource })[];
};

function truncateWords(text: string, limit: number) {
  const words = text.trim().split(/\s+/);
  if (words.length <= limit) return text.trim();
  return `${words.slice(0, limit).join(' ')}…`;
}

function getDomain(homepageUrl: string | null | undefined): string {
  if (!homepageUrl) return '';
  try {
    return new URL(homepageUrl).hostname;
  } catch {
    return '';
  }
}

function distinctSourceCount(articles: (PrismaArticle & { source: PrismaSource })[]) {
  const ids = new Set(articles.map((a) => a.source?.id ?? a.source?.name ?? '').filter(Boolean));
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
  // Include all articles (including Google News) so we always show multiple links and avoid 404
  return story;
}

export default async function StoryPage({ params }: { params: { id: string } }) {
  const story = await getStory(params.id);
  if (!story) return notFound();
  if (story.articles.length === 0) return notFound();

  const primary = story.articles[0];
  const heroImage = primary.top_image_url || 'https://images.unsplash.com/photo-1504711434969-e33886168f5c?w=1200&q=80';
  const sourceCount = distinctSourceCount(story.articles);

  return (
    <div className="min-h-screen bg-surface-50">
      <div className="mx-auto max-w-5xl px-4 py-8">
        <Link
          href="/"
          className="mb-4 inline-block text-sm text-surface-500 hover:text-surface-700"
        >
          ← חזרה לפיד
        </Link>

        {/* Hero section */}
        <div className="overflow-hidden rounded-3xl border border-surface-200 bg-white shadow-card">
          <div className="relative aspect-[16/7] w-full overflow-hidden bg-surface-100">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={heroImage}
              alt=""
              className="h-full w-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/10 to-transparent" />
            <div className="absolute bottom-0 right-0 p-6 text-right text-white">
              <p className="mb-2 text-xs uppercase tracking-[0.2em] text-white/70">
                זווית סיפור
              </p>
              <h1 className="text-2xl font-semibold leading-tight md:text-3xl">
                {story.title || primary.title}
              </h1>
              <p className="mt-2 text-xs text-white/70">
                {new Date(story.createdAt).toLocaleString('he-IL', {
                  day: 'numeric',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </p>
            </div>
          </div>

          <div className="space-y-6 p-6">
            {/* Summary */}
            <section className="rounded-xl bg-surface-50 p-4">
              <h2 className="mb-2 text-sm font-semibold text-surface-700">סיכום</h2>
              {story.summary ? (
                <p className="text-sm leading-relaxed text-surface-800">{story.summary}</p>
              ) : (
                <p className="text-sm italic text-surface-500">Generating summary...</p>
              )}
            </section>

            {/* Sources list — includes Google News so there’s always more than one link */}
            <section>
              <h2 className="mb-3 text-sm font-semibold text-surface-700">
                מקורות המסקרים את הסיפור · {sourceCount} מקורות
              </h2>
              <div className="space-y-2">
                {story.articles.map((article) => {
                  const domain = getDomain(article.source?.homepage_url ?? undefined);
                  const favicon = domain
                    ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32`
                    : null;
                  return (
                  <a
                    key={article.id}
                    href={article.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-start gap-3 rounded-xl border border-surface-200 bg-surface-50/80 p-4 text-right transition hover:border-accent/40 hover:bg-white hover:shadow-card-hover"
                  >
                    {favicon && (
                      <img
                        src={favicon}
                        alt=""
                        className="mt-0.5 h-5 w-5 shrink-0 rounded-full object-contain"
                        width={20}
                        height={20}
                      />
                    )}
                    <div className="min-w-0 flex-1">
                    <div className="mb-1 flex items-center justify-between gap-2 text-xs text-surface-500">
                      <span className="font-medium text-surface-700">
                        {article.source?.name ?? 'מקור'}
                      </span>
                      {article.published_at && (
                        <span>
                          {new Date(article.published_at as unknown as string).toLocaleString(
                            'he-IL',
                            {
                              day: 'numeric',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            }
                          )}
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-semibold text-surface-900">
                      {article.title}
                    </p>
                    {article.description && (
                      <p className="mt-1 text-sm text-surface-600">
                        {truncateWords(article.description, 20)}
                      </p>
                    )}
                    </div>
                  </a>
                  );
                })}
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}

