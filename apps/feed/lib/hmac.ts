import { createHmac, timingSafeEqual } from 'node:crypto';

/** Max clock skew / replay window for signed webhooks. */
export const MAX_SKEW_SEC = 300;

/**
 * Remembers signatures already used, so a captured request can't be resent inside the window.
 * Per server instance (in memory): enough for one long-lived Node server; on many instances a resend
 * can at worst refresh the cache once more per instance.
 */
export class ReplayGuard {
  private seen = new Map<string, number>();
  /** True the first time a signature is seen within its window, false on a replay. */
  firstUse(signature: string, nowSec = Math.floor(Date.now() / 1000)): boolean {
    for (const [k, exp] of this.seen) if (exp < nowSec) this.seen.delete(k);
    if (this.seen.has(signature)) return false;
    // A ts can be up to MAX_SKEW_SEC in the future, so it stays valid for up to 2x the window.
    this.seen.set(signature, nowSec + 2 * MAX_SKEW_SEC);
    return true;
  }
}

export function sign(secret: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
}

/**
 * Verifies `X-Zaviot-Signature: sha256=<hex HMAC-SHA256(secret, raw body)>` and that the body's
 * `ts` (unix seconds) is within MAX_SKEW_SEC of `nowSec`. Constant-time compare.
 */
export function verifySigned(
  secret: string | undefined,
  body: string,
  signature: string | null,
  nowSec = Math.floor(Date.now() / 1000),
): { ok: true; payload: Record<string, unknown> } | { ok: false; reason: string } {
  if (!secret) return { ok: false, reason: 'not configured' };
  if (!signature) return { ok: false, reason: 'missing signature' };
  const expected = Buffer.from(sign(secret, body));
  const got = Buffer.from(signature.trim());
  if (expected.length !== got.length || !timingSafeEqual(expected, got))
    return { ok: false, reason: 'bad signature' };
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return { ok: false, reason: 'bad json' };
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload))
    return { ok: false, reason: 'bad json' };
  const ts = (payload as Record<string, unknown>).ts;
  if (typeof ts !== 'number' || Math.abs(nowSec - ts) > MAX_SKEW_SEC) return { ok: false, reason: 'stale' };
  return { ok: true, payload: payload as Record<string, unknown> };
}
