import { NextResponse } from 'next/server';
import { getHealth } from '@/lib/queries';

export const dynamic = 'force-dynamic';

/** Minutes without a successful pipeline run before the site reports itself stale. */
const MAX_AGE_MIN = Number(process.env.HEALTH_MAX_AGE_MIN ?? 60);

/** Uptime probe: 200 when the DB answers and the last good pipeline run is fresh, else 503. */
export async function GET() {
  const headers = { 'Cache-Control': 'no-store' };
  try {
    const h = await getHealth();
    const ageMin = h.lastOkAt ? Math.round((Date.now() - Date.parse(h.lastOkAt)) / 60000) : null;
    const fresh = ageMin !== null && ageMin <= MAX_AGE_MIN;
    return NextResponse.json(
      {
        ok: fresh,
        db: 'up',
        lastOkRunAt: h.lastOkAt,
        lastRunAgeMin: ageMin,
        maxAgeMin: MAX_AGE_MIN,
        latestArticleAt: h.latestArticleAt,
      },
      { status: fresh ? 200 : 503, headers },
    );
  } catch (e) {
    console.error('health: database unreachable', e);
    return NextResponse.json({ ok: false, db: 'down' }, { status: 503, headers });
  }
}
