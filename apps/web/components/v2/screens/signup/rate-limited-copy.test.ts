import { describe, expect, it } from 'vitest';
import { rateLimitedCopy, SEND_COPY, sendLinkResult } from './send-link';
import { LOGIN_COPY, rateLimitedLines } from '../login/login-copy';

const AT = '2026-12-09T23:42:00.000Z';

describe('what a form says when it is refused for too many links (note 189)', () => {
  it('names the time from nextAllowedAt, in the viewer’s zone', () => {
    expect(rateLimitedCopy(AT, 'America/New_York')).toBe(
      'Too many sign-in links in the last hour. Try again at 6:42 pm, or use the last link we sent if you still have it.',
    );
    expect(rateLimitedCopy(AT, 'Europe/London')).toBe(
      'Too many sign-in links in the last hour. Try again at 11:42 pm, or use the last link we sent if you still have it.',
    );
  });

  it('says "later" when the route gave no time, or an unreadable one', () => {
    const later =
      'Too many sign-in links in the last hour. Try again later, or use the last link we sent if you still have it.';
    expect(rateLimitedCopy(null)).toBe(later);
    expect(rateLimitedCopy('not a date')).toBe(later);
    expect(SEND_COPY.rate_limited).toBe(later);
  });

  it('gives the login form the same time, and no form says "address or network"', () => {
    expect(rateLimitedLines(AT, 'America/New_York')).toEqual([
      'Too many sign-in links in the last hour.',
      'Nothing was sent. Try again at 6:42 pm, or use the last link we sent if you still have it.',
    ]);
    const all = JSON.stringify([SEND_COPY, LOGIN_COPY.refused]);
    expect(all).not.toContain('address or network');
  });
});

describe('sendLinkResult keeps the route’s nextAllowedAt for the form', () => {
  const answer = (status: number, body: unknown) => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;
  };

  it('reads it from a 429, and the copy built from it names the time', async () => {
    answer(429, { code: 'rate_limited', nextAllowedAt: AT });
    const r = await sendLinkResult({ email: 'a@b.com' });
    expect(r).toEqual({ outcome: 'rate_limited', nextAllowedAt: AT });
    expect(rateLimitedCopy(r.nextAllowedAt, 'America/New_York')).toContain('Try again at 6:42 pm');
  });

  it('has none on a 429 that gave no time (Supabase’s own refusal), nor on a send', async () => {
    answer(429, { code: 'rate_limited' });
    expect(await sendLinkResult({ email: 'a@b.com' })).toEqual({
      outcome: 'rate_limited',
      nextAllowedAt: null,
    });
    answer(200, { ok: true });
    expect(await sendLinkResult({ email: 'a@b.com' })).toEqual({
      outcome: 'sent',
      nextAllowedAt: null,
    });
  });
});
