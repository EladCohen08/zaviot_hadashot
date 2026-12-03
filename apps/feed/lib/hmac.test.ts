import { describe, expect, it } from 'vitest';
import { ReplayGuard, sign, verifySigned } from './hmac';

const secret = 's3cret';
const now = 1_780_000_000;
const body = JSON.stringify({ ts: now, story_ids: ['a'] });

describe('verifySigned', () => {
  it('accepts a fresh, correctly signed body', () => {
    const r = verifySigned(secret, body, sign(secret, body), now + 10);
    expect(r.ok).toBe(true);
  });
  it('rejects a wrong secret, a tampered body and a missing header', () => {
    expect(verifySigned(secret, body, sign('other', body), now).ok).toBe(false);
    expect(verifySigned(secret, `${body} `, sign(secret, body), now).ok).toBe(false);
    expect(verifySigned(secret, body, null, now).ok).toBe(false);
  });
  it('rejects replays outside the 5-minute window', () => {
    expect(verifySigned(secret, body, sign(secret, body), now + 301)).toEqual({ ok: false, reason: 'stale' });
  });
  it('is closed when no secret is configured', () => {
    expect(verifySigned(undefined, body, sign(secret, body), now)).toEqual({
      ok: false,
      reason: 'not configured',
    });
  });
});

describe('ReplayGuard', () => {
  it('accepts a signature once, refuses it again inside the window, forgets it after', () => {
    const g = new ReplayGuard();
    const s = sign(secret, body);
    expect(g.firstUse(s, now)).toBe(true);
    expect(g.firstUse(s, now + 60)).toBe(false);
    expect(g.firstUse(sign(secret, JSON.stringify({ ts: now + 1 })), now + 60)).toBe(true);
    expect(g.firstUse(s, now + 601)).toBe(true);
  });
});
