import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { ReplayGuard, verifySigned } from '@/lib/hmac';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const replays = new ReplayGuard();

/**
 * Called by the pipeline after each run. Contract:
 *   POST /api/revalidate
 *   body: {"ts": <unix seconds>}             (anything else in the body is ignored)
 *   X-Zaviot-Signature: sha256=<hex HMAC-SHA256(REVALIDATE_SECRET, raw body)>
 * Refreshes every cached page (they share the same data). 401 on a bad or stale signature;
 * 409 when the same signed body is sent again (each call needs a fresh ts).
 */
export async function POST(req: Request) {
  const body = await req.text();
  const v = verifySigned(process.env.REVALIDATE_SECRET, body, req.headers.get('x-zaviot-signature'));
  if (!v.ok) {
    return NextResponse.json(
      { ok: false, error: v.reason },
      { status: v.reason === 'not configured' ? 503 : 401 },
    );
  }
  const sig = req.headers.get('x-zaviot-signature') ?? '';
  if (!replays.firstUse(sig.trim())) {
    return NextResponse.json({ ok: false, error: 'replayed' }, { status: 409 });
  }
  revalidatePath('/', 'layout');
  return NextResponse.json({ ok: true, revalidated: 'all', at: new Date().toISOString() });
}
