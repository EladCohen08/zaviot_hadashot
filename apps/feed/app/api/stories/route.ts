import { NextResponse } from 'next/server';
import { prisma } from '@zaviot/db';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function isDbUnreachableError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const code = (e as { code?: string }).code;
  const message = String((e as { message?: string }).message ?? '');
  // Prisma "can't reach database" / connection timeout
  if (code === 'P1001') return true;
  // DNS resolution failure (e.g. EAI_AGAIN)
  if (code === 'EAI_AGAIN' || code === 'ENOTFOUND') return true;
  if (message.includes("Can't reach database") || message.includes('getaddrinfo')) return true;
  return false;
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const q = (searchParams.get('q') ?? '').trim();

    const where =
      q.length > 0
        ? {
            OR: [
              { title: { contains: q, mode: 'insensitive' as const } },
              {
                articles: {
                  some: {
                    OR: [
                      { title: { contains: q, mode: 'insensitive' as const } },
                      {
                        description: {
                          contains: q,
                          mode: 'insensitive' as const,
                        },
                      },
                      {
                        source: {
                          name: { contains: q, mode: 'insensitive' as const },
                        },
                      },
                    ],
                  },
                },
              },
            ],
          }
        : {};

    const stories = await prisma.story.findMany({
      where,
      orderBy: { lastActivityAt: 'desc' },
      take: 50,
      include: {
        articles: {
          include: {
            source: true,
          },
          orderBy: { published_at: 'desc' },
        },
      },
    });

    // Only return stories that have at least 2 distinct sources (real "Zaviot" perspective).
    const cleaned = stories
      .map((story) => {
        // Drop Google News "proxy" articles; we only care about real publishers here.
        const filteredArticles = story.articles.filter(
          (a) => (a.source as { name?: string })?.name !== 'Google News'
        );
        // Story time = time of the FIRST article (earliest published_at in the cluster).
        const dates = filteredArticles
          .map((a) => (a.published_at ? new Date(a.published_at).getTime() : NaN))
          .filter((t) => !Number.isNaN(t));
        const firstArticleAt =
          dates.length > 0 ? new Date(Math.min(...dates)).toISOString() : undefined;
        return {
          ...story,
          articles: filteredArticles,
          firstArticleAt,
        };
      })
      .filter((story) => {
        // Require at least two distinct real sources after filtering.
        const sourceKeys = new Set(
          story.articles.map(
            (a) =>
              (a.source as { id?: string; name?: string })?.id ??
              (a.source as any)?.name ??
              ''
          )
        );
        return sourceKeys.size >= 2;
      })
      .sort((a, b) => {
        // Order by first article time (newest first); fallback to lastActivityAt.
        const ta = a.firstArticleAt ? new Date(a.firstArticleAt).getTime() : 0;
        const tb = b.firstArticleAt ? new Date(b.firstArticleAt).getTime() : 0;
        if (ta !== tb) return tb - ta;
        return (
          new Date(b.lastActivityAt).getTime() - new Date(a.lastActivityAt).getTime()
        );
      });

    return NextResponse.json(cleaned);
  } catch (e) {
    if (isDbUnreachableError(e)) {
      // Graceful degradation: return empty list so UI doesn't 500; one short log
      console.warn('Stories API: database temporarily unreachable');
      return NextResponse.json([], {
        headers: { 'X-Stories-Offline': '1' },
      });
    }
    console.error('Stories API error:', e);
    return NextResponse.json(
      { error: 'Failed to fetch stories' },
      { status: 500 }
    );
  }
}
