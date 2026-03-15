import { NextResponse } from 'next/server';
import { prisma } from '@zaviot/db';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function isDbUnreachableError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const code = (e as { code?: string }).code;
  const message = String((e as { message?: string }).message ?? '');
  if (code === 'P1001') return true;
  if (code === 'EAI_AGAIN' || code === 'ENOTFOUND') return true;
  if (message.includes("Can't reach database") || message.includes('getaddrinfo')) return true;
  return false;
}

export async function GET() {
  try {
    const articles = await prisma.article.findMany({
      where: { category: 'Mivzak' },
      orderBy: { published_at: 'desc' },
      take: 30,
      include: { source: true },
    });

    return NextResponse.json(articles);
  } catch (e) {
    if (isDbUnreachableError(e)) {
      console.warn('Flashes API: database temporarily unreachable');
      return NextResponse.json([], {
        headers: { 'X-Flashes-Offline': '1' },
      });
    }
    console.error('Flashes API error:', e);
    return NextResponse.json({ error: 'Failed to fetch flashes' }, { status: 500 });
  }
}

