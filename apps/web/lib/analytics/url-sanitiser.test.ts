import { describe, expect, it } from 'vitest';
import { landingShape } from './first-touch';
import {
  sanitiseUrl,
  sanitiseUrlProperties,
  UNREADABLE_URL,
  URL_PROPERTIES,
} from './url-sanitiser';

const UUID = '3f2b9c1e-8d4a-4b6f-9a1c-2e7d5f0b8c3a';

describe('sanitiseUrl (A-1)', () => {
  it('writes a check id in /audit/<uuid> as ~', () => {
    expect(sanitiseUrl(`/audit/${UUID}`)).toBe('/audit/~');
  });

  it('writes a site uuid in /sites/<uuid> as ~, and keeps the slugs after it', () => {
    expect(sanitiseUrl(`/sites/${UUID}`)).toBe('/sites/~');
    expect(sanitiseUrl(`/sites/${UUID}/fixes`)).toBe('/sites/~/fixes');
  });

  it('keeps a lowercase slug, as in /r/<slug>', () => {
    // S-13: a share link's slug is hidden even when it is a lowercase word.
    expect(sanitiseUrl('/r/acme-weekly-report')).toBe('/r/~');
    expect(sanitiseUrl('/blog/ai-crawler-access-test-2026')).toBe(
      '/blog/ai-crawler-access-test-2026',
    );
  });

  it('writes 8+ digits, 16+ hex characters and non-slug segments as ~', () => {
    expect(sanitiseUrl('/orders/12345678')).toBe('/orders/~');
    expect(sanitiseUrl('/x/0123456789abcdef')).toBe('/x/~');
    expect(sanitiseUrl('/compare/acme.com/rival.co.uk')).toBe('/compare/~/~');
    expect(sanitiseUrl('/r/Mixed_Case')).toBe('/r/~');
    // Seven digits and fifteen hex characters are short enough to be names.
    expect(sanitiseUrl('/x/1234567')).toBe('/x/1234567');
    expect(sanitiseUrl('/x/abcdef0123456ab')).toBe('/x/abcdef0123456ab');
  });

  it('removes ?token= and ?code=, and the fragment', () => {
    expect(sanitiseUrl('/login/verify?token=secret-abc')).toBe('/login/verify');
    expect(sanitiseUrl('/auth/callback?code=xyz123#access_token=t')).toBe('/auth/callback');
    expect(sanitiseUrl('https://crawlmouse.com/login/verify?token=secret-abc&code=1')).toBe(
      'https://crawlmouse.com/login/verify',
    );
  });

  it('keeps ?utm_source=x&ref=y, and drops the rest of the query', () => {
    expect(sanitiseUrl('/?utm_source=x&ref=y')).toBe('/?utm_source=x&ref=y');
    expect(sanitiseUrl('/pricing?utm_source=x&token=t&ref=y&utm_campaign=z')).toBe(
      '/pricing?utm_source=x&ref=y&utm_campaign=z',
    );
  });

  it('keeps the origin and the path shape of an absolute address', () => {
    expect(sanitiseUrl(`https://crawlmouse.com/audit/${UUID}?utm_medium=email`)).toBe(
      'https://crawlmouse.com/audit/~?utm_medium=email',
    );
    expect(sanitiseUrl(`https://preview-abc.vercel.app/sites/${UUID}`)).toBe(
      'https://preview-abc.vercel.app/sites/~',
    );
    expect(sanitiseUrl('http://localhost:3000/')).toBe('http://localhost:3000/');
  });

  it('sanitises a referrer’s path and query, keeping its origin', () => {
    expect(sanitiseUrl('https://www.google.com/search?q=crawlmouse+acme.com')).toBe(
      'https://www.google.com/search',
    );
    expect(sanitiseUrl(`https://crawlmouse.com/audit/${UUID}`)).toBe(
      'https://crawlmouse.com/audit/~',
    );
    expect(sanitiseUrl('$direct')).toBe('$direct');
  });

  it.each([
    ['a number', 42],
    ['an object', { href: '/audit/x' }],
    ['not an address', 'not a url at all'],
    ['another scheme', 'javascript:alert(1)'],
    ['a data address', 'data:text/plain,hello'],
    ['protocol-relative', `//evil.example/${UUID}`],
    ['a broken host', 'https://exa mple.com/'],
  ])('returns a safe value for %s', (_name, raw) => {
    expect(sanitiseUrl(raw)).toBe(UNREADABLE_URL);
  });

  it('uses the first-touch rule for the path (one rule for both)', () => {
    for (const p of [`/audit/${UUID}`, '/compare/a.com/b.com', '/blog/x-y', '/a//b/', '/']) {
      expect(sanitiseUrl(p)).toBe(landingShape(p));
    }
  });
});

describe('sanitiseUrlProperties', () => {
  it('rewrites each address property and leaves the others', () => {
    const props: Record<string, unknown> = {
      grade: 'B',
      $host: 'crawlmouse.com',
      $initial_referrer: null,
    };
    for (const key of URL_PROPERTIES) props[key] = `https://crawlmouse.com/audit/${UUID}?token=t`;
    props.$initial_referrer = null;
    const out = sanitiseUrlProperties(props);
    for (const key of URL_PROPERTIES) {
      if (key === '$initial_referrer') continue;
      expect(out[key], key).toBe('https://crawlmouse.com/audit/~');
    }
    expect(out.$initial_referrer).toBeNull();
    expect(out.grade).toBe('B');
    expect(out.$host).toBe('crawlmouse.com');
    expect(JSON.stringify(out)).not.toContain(UUID);
  });
});
