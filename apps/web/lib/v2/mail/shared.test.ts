import { afterEach, describe, expect, it, vi } from 'vitest';
import { bounded, html, oneLine } from './escape';
import { buildOutgoing } from './headers';
import { layout, OWNER_URL, textFrame } from './layout';
import { checkUrl, mailOrigin, PRODUCTION_MAIL_ORIGIN } from './links';
import { alertTemplate, pageUrl } from './templates/alert';
import { htmlTargets } from './templates/inspect';
import {
  linkSecret,
  signAddressStop,
  signUnsubscribe,
  verifyUnsubscribe,
} from './unsubscribe-token';

const SECRET = 's'.repeat(40);
const SEAT = '11111111-2222-4333-8444-555555555555';
const NOW = new Date('2026-11-13T10:00:00.000Z');

describe('escape (D3)', () => {
  it('escapes the five HTML characters', () => {
    expect(html(`<a href="x" onclick='y'>&</a>`)).toBe(
      '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;',
    );
  });
  it('bounds by code points, with an ellipsis, and replaces control characters', () => {
    expect(bounded('abcdef', 4)).toBe('abc…');
    expect(bounded('abc', 3)).toBe('abc');
    expect([...bounded('😀'.repeat(10), 5)]).toHaveLength(5);
    expect(bounded('a\u0000b\u2028c', 10)).toBe('a b c');
  });
  it('folds lines for a one-line value', () => {
    expect(oneLine(' a\r\n\tb   c ', 20)).toBe('a b c');
  });
});

describe('layout', () => {
  it('escapes the title and the reason, and links unsubscribe only when given', () => {
    const out = layout({ title: '<b>x</b>', body: '<p>ok</p>', why: 'Because <you>' });
    expect(out).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(out).toContain('Because &lt;you&gt;');
    expect(out).not.toContain('Unsubscribe');
    expect(
      layout({
        title: 't',
        body: '',
        why: 'w',
        unsubscribeUrl: 'https://crawlmouse.com/unsubscribe?t=a"b',
      }),
    ).toContain('href="https://crawlmouse.com/unsubscribe?t=a&quot;b"');
  });
});

describe('the frame (D2: v2-emails.html, handoff emails.md)', () => {
  const out = layout({
    title: 'Subject',
    heading: 'Heading',
    preheader: 'Pre <x>',
    body: '<p>b</p>',
    why: 'w',
  });
  it('opens with the mark and the wordmark, linked to our site', () => {
    expect(htmlTargets(out).slice(0, 2)).toEqual([
      'https://crawlmouse.com/',
      'https://crawlmouse.com/email/crawlmouse-mark-64.png',
    ]);
    expect(out).toMatch(/>crawl<\/span><span class="em-brand"[^>]*>mouse<\/span>/);
  });
  it('ends with the owner: the mark, Nahl Technologies Inc., crawlmouse.com and nahltech.com', () => {
    expect(htmlTargets(out).slice(-3)).toEqual([
      'https://crawlmouse.com/email/crawlmouse-mark-64.png',
      'https://crawlmouse.com/',
      OWNER_URL,
    ]);
    expect(OWNER_URL).toBe('https://nahltech.com');
    expect(out).toMatch(
      /Nahl Technologies Inc\. &#183; <a [^>]*>crawlmouse\.com<\/a> &#183; <a [^>]*>nahltech\.com<\/a>/,
    );
  });
  it('shows the heading in the card, the subject as the title, and the preheader hidden, escaped', () => {
    expect(out).toContain('<title>Subject</title>');
    expect(out).toMatch(/<h1[^>]*>Heading<\/h1>/);
    expect(out).toMatch(/<div style="display:none[^"]*" aria-hidden="true">Pre &lt;x&gt;<\/div>/);
    expect(layout({ title: 'T', body: '', why: 'w' })).toMatch(/<h1[^>]*>T<\/h1>/);
  });
  it('carries the dark colours for prefers-color-scheme and for Outlook.com, for each class it uses', () => {
    const style = /<style>([^<]*)<\/style>/.exec(out)![1]!;
    const used = new Set([...out.matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1]!.split(' ')));
    for (const cls of used) {
      if (cls === 'em-pad') continue; // padding, at phone width only
      expect(style, cls).toContain(`:root .${cls}{`);
      expect(style, cls).toContain(`[data-ogsc] .${cls}{`);
    }
    expect(style).toContain('@media (max-width:620px){.em-pad{');
  });
  // D2's values, read from research/emails/*.html, held here so a change to any is a named red
  // (Q2's #336 survivors M6, M10, M11).
  it('draws the header mark at 32 px, as D2 does', () => {
    const first = /<img [^>]*>/.exec(out)![0];
    expect(first).toContain('src="https://crawlmouse.com/email/crawlmouse-mark-64.png"');
    expect(first).toContain('width="32" height="32"');
    expect(first).toMatch(/style="[^"]*width:32px;height:32px/);
  });
  it('lays the card out 600 px wide at most, as D2 does', () => {
    expect(out).toContain(
      '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="width:100%;max-width:600px">',
    );
  });
  it('paints the card #111a2b in dark mode, for both dark selectors, as D2 does', () => {
    const style = /<style>([^<]*)<\/style>/.exec(out)![1]!;
    expect(style).toContain(':root .em-card{background:#111a2b!important;');
    expect(style).toContain('[data-ogsc] .em-card{background:#111a2b!important;');
  });
  it('frames the plain-text part: "Crawlmouse" first, then both addresses after "--"', () => {
    expect(textFrame('Body').split('\n')).toEqual([
      'Crawlmouse',
      '',
      'Body',
      '',
      '--',
      'Crawlmouse: https://crawlmouse.com',
      'Nahl Technologies Inc.: https://nahltech.com',
    ]);
  });
  it('frames the text part of every message sent (headers.ts buildOutgoing)', () => {
    const sent = buildOutgoing({
      to: 'a@example.com',
      mail: { subject: 's', text: 'Body', html: '<p>h</p>' },
      idempotencyKey: 'k',
    });
    expect(sent.text).toBe(textFrame('Body'));
    expect(sent.html).toBe('<p>h</p>');
  });
});

describe('the unsubscribe token (D7)', () => {
  it('round-trips a seat and a kind', () => {
    const t = signUnsubscribe(SECRET, SEAT, 'alerts', NOW);
    expect(verifyUnsubscribe(SECRET, t, NOW)).toEqual({ ok: true, seatId: SEAT, kind: 'alerts' });
  });
  it('round-trips an address by its hash, and signs nothing but a hash (issue #529)', () => {
    const hash = 'ab'.repeat(32);
    expect(verifyUnsubscribe(SECRET, signAddressStop(SECRET, hash, NOW), NOW)).toEqual({
      ok: true,
      addressHash: hash,
      kind: 'address',
    });
    for (const bad of ['dana@example.com', SEAT, hash.toUpperCase(), '']) {
      expect(() => signAddressStop(SECRET, bad, NOW)).toThrow(RangeError);
    }
  });
  it('expires after its days', () => {
    const t = signUnsubscribe(SECRET, SEAT, 'summary', NOW, 1);
    expect(verifyUnsubscribe(SECRET, t, new Date(NOW.getTime() + 86_400_000 - 1000)).ok).toBe(true);
    expect(verifyUnsubscribe(SECRET, t, new Date(NOW.getTime() + 86_400_000))).toEqual({
      ok: false,
      reason: 'expired',
    });
  });
  it('refuses another secret, an edited payload and a malformed token', () => {
    const t = signUnsubscribe(SECRET, SEAT, 'alerts', NOW);
    expect(verifyUnsubscribe('o'.repeat(40), t, NOW)).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
    const [p, mac] = t.split('.');
    const edited = Buffer.from(JSON.stringify({ s: SEAT, k: 'summary', x: 9e9 })).toString(
      'base64url',
    );
    expect(verifyUnsubscribe(SECRET, `${edited}.${mac}`, NOW)).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
    for (const bad of ['', 'a', `${p}.${mac}.x`, `${p}!.${mac}`, 'x'.repeat(600)]) {
      expect(verifyUnsubscribe(SECRET, bad, NOW).ok).toBe(false);
    }
  });
  it('treats a missing or short secret as unset', () => {
    expect(linkSecret({})).toBeNull();
    expect(linkSecret({ EMAIL_LINK_SECRET: 'short' })).toBeNull();
    expect(linkSecret({ EMAIL_LINK_SECRET: SECRET })).toBe(SECRET);
  });
});

describe('the page links (links.ts and templates/alert.ts)', () => {
  it('share one origin and refuse the same ids', () => {
    const id = 'c0000000-0000-4000-8000-0000000000aa';
    expect(pageUrl('/audit/', id)).toBe(checkUrl(id));
    for (const bad of ['', 'x', `${id}/../alerts`, id.toUpperCase(), `${id} `]) {
      expect(() => pageUrl('/audit/', bad)).toThrow(RangeError);
      expect(() => checkUrl(bad)).toThrow(RangeError);
    }
  });
});

describe('mailOrigin: where mail links point (F-253)', () => {
  afterEach(() => vi.unstubAllEnvs());
  const id = 'c0000000-0000-4000-8000-0000000000aa';

  it('is production with no origin named', () => {
    vi.stubEnv('NEXT_PUBLIC_BASE_URL', '');
    expect(mailOrigin()).toBe('https://crawlmouse.com');
    expect(PRODUCTION_MAIL_ORIGIN).toBe('https://crawlmouse.com');
  });

  it('is the deployment’s own origin, so staging’s mail opens staging, in every link builder', () => {
    vi.stubEnv('NEXT_PUBLIC_BASE_URL', 'https://staging.crawlmouse.example/');
    expect(mailOrigin()).toBe('https://staging.crawlmouse.example');
    expect(checkUrl(id)).toBe(`https://staging.crawlmouse.example/audit/${id}`);
    expect(pageUrl('/sites/', id)).toBe(`https://staging.crawlmouse.example/sites/${id}`);
  });

  it('points every link of an alert at that origin: check, fix and rules pages (F-253)', () => {
    vi.stubEnv('NEXT_PUBLIC_BASE_URL', 'https://staging.crawlmouse.example');
    const unsubscribe = 'https://staging.crawlmouse.example/unsubscribe?t=x.y';
    const m = alertTemplate({
      host: 'shop.example',
      checkId: id,
      checkedAt: '2026-11-13T10:58:00Z',
      zone: 'UTC',
      rules: [],
      unsubscribeUrl: unsubscribe,
      changes: [
        {
          kind: 'opened',
          subject: 'orphans',
          severity: 'warn',
          summary: '3 orphan pages',
          where: '/blog/*',
          pages_affected: 3,
          ua: null,
          grade_deltas: [],
          fix_id: 'f0000000-0000-4000-8000-000000000001',
        },
      ],
    });
    // The owner's site (layout.ts) is the one target off our origin, by design; the rest, the
    // frame's own included, are on staging.
    const targets = htmlTargets(m.html).filter((t) => t !== OWNER_URL);
    // The check, the fix, the rules page and the unsubscribe page: four, all on staging.
    expect(targets.length).toBeGreaterThanOrEqual(4);
    for (const t of targets) expect(t, t).toMatch(/^https:\/\/staging\.crawlmouse\.example\//);
    expect(targets).toContain('https://staging.crawlmouse.example/alerts');
  });

  it('falls back to production for anything but a bare https origin', () => {
    for (const odd of [
      'http://staging.crawlmouse.example',
      'https://staging.crawlmouse.example/path',
      'https://staging.crawlmouse.example?x=1',
      'https://user:pw@staging.crawlmouse.example',
      'javascript:alert(1)',
      'not a url',
    ]) {
      vi.stubEnv('NEXT_PUBLIC_BASE_URL', odd);
      expect(mailOrigin(), odd).toBe('https://crawlmouse.com');
    }
  });
});
