/** Issue #696: which typed addresses name a page of the site, and which name the same page. */
import { describe, expect, it } from 'vitest';
import { pageAddress, WATCHED_PATH_MAX, WATCHED_URL_MAX } from './watched-page-address';

const HOST = 'shop.example';
const of = (typed: string, host = HOST) => pageAddress(typed, host);
const why = (typed: string, host = HOST) => {
  const a = of(typed, host);
  return a.ok ? `stored ${a.url}` : a.why;
};

describe('a page of the site', () => {
  it.each([
    ['https://shop.example/pricing', 'https://shop.example/pricing', '/pricing'],
    ['  /pricing  ', 'https://shop.example/pricing', '/pricing'],
    ['HTTPS://SHOP.Example/Pricing', 'https://shop.example/Pricing', '/Pricing'],
    ['http://shop.example/pricing/', 'http://shop.example/pricing/', '/pricing'],
    ['https://shop.example:443/a#top', 'https://shop.example/a', '/a'],
    ['https://shop.example', 'https://shop.example/', '/'],
    ['/', 'https://shop.example/', '/'],
    ['/a?b=1', 'https://shop.example/a?b=1', '/a?b=1'],
    ['/users/@name', 'https://shop.example/users/@name', '/users/@name'],
    ['/a/../b', 'https://shop.example/b', '/b'],
  ])('%s is stored as %s, page %s', (typed, url, path) => {
    expect(of(typed)).toEqual({ ok: true, url, path });
  });

  it('is the same page by scheme, host case, trailing slash and fragment', () => {
    const paths = [
      '/a',
      '/a/',
      '/a#x',
      'http://shop.example/a',
      'https://SHOP.EXAMPLE/a/#y',
      'https://shop.example/a',
    ].map((t) => {
      const a = of(t);
      return a.ok && a.path;
    });
    expect(new Set(paths)).toEqual(new Set(['/a']));
  });
});

describe('an address that is refused', () => {
  it.each([
    ['another host', 'https://evil.example/a'],
    ['a subdomain', 'https://www.shop.example/a'],
    ['a parent domain', 'https://example/a'],
    ['a host that starts the same', 'https://shop.example.evil.test/a'],
    ['another port', 'https://shop.example:8443/a'],
    ['no scheme but a host', '//evil.example/a'],
    ['a backslash for a slash', '/\\evil.example/a'],
    ['loopback', 'http://127.0.0.1/'],
    ['localhost', 'http://localhost/'],
    ['a private address', 'http://10.0.0.1/'],
    ['cloud metadata', 'http://169.254.169.254/latest/meta-data/'],
    ['IPv6 loopback', 'http://[::1]/'],
    ['IPv6 link-local', 'http://[fe80::1]/'],
    ['IPv4 inside IPv6', 'http://[::ffff:127.0.0.1]/'],
    ['a decimal address', 'http://2130706433/'],
    ['a hex address', 'http://0x7f000001/'],
    ['an octal address', 'http://0177.0.0.1/'],
  ])('%s', (_what, typed) => {
    expect(why(typed)).toBe('other_host');
  });

  it.each(['127.0.0.1', '10.0.0.1', '[::1]'])('an IP address, were a site’s host %s', (host) => {
    expect(why(`http://${host}/`, host)).toBe('other_host');
  });

  it.each([
    'https://user:pass@shop.example/a',
    'https://user@shop.example/a',
    'https://@shop.example/a',
    'https://shop.example@evil.example/a',
    'ftp://shop.example/a',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,x',
    'shop.example/a',
    'pricing',
    'https:shop.example/a',
    'https://',
    'https://shop.example/a\nb',
    '/a\tb',
  ])('%j is not an address', (typed) => {
    expect(why(typed)).toBe('not_an_address');
  });

  it('nothing at all, and only spaces', () => {
    expect([why(''), why('   ')]).toEqual(['empty', 'empty']);
  });

  it('a path over its length, its query counted and once encoded; the host is not counted', () => {
    const base = `https://${HOST}/`;
    const room = WATCHED_PATH_MAX - 1;
    expect(WATCHED_PATH_MAX).toBe(300);
    expect(of(base + 'a'.repeat(room)).ok).toBe(true);
    expect(why(base + 'a'.repeat(room + 1))).toBe('too_long');
    expect(of(`/${'a'.repeat(room - 4)}?b=1`).ok).toBe(true);
    expect(why(`/${'a'.repeat(room - 3)}?b=1`)).toBe('too_long');
    expect(why(`/${'a'.repeat(599)}`)).toBe('too_long');
    // Each of these is six characters once encoded.
    expect(why(`/${'é'.repeat(60)}`)).toBe('too_long');
  });

  it('over the length the database holds, whatever its path', () => {
    expect(why(`/a#${'b'.repeat(WATCHED_URL_MAX)}`)).toBe('too_long');
  });
});
