/**
 * The detectors under the fair rules (issue #595): the tier of each hreflang condition, and the
 * files `canonical_mismatch` gives no record. Without `fair_rules` the records are
 * what they were.
 */
import { describe, expect, it } from 'vitest';
import { site, u, type PageSpec } from '../../../fixtures/v2/detectors/builders.js';
import {
  detectCanonicalMismatch,
  hasNonPageExtension,
  NON_PAGE_EXTENSIONS,
} from './canonical-mismatch.js';
import { detectHreflangGaps, hasHreflangError, HREFLANG_TIER } from './hreflang-gaps.js';
import { CONDITIONS, type DetectorInput, type HreflangLink } from './types.js';

const fair = (input: DetectorInput, files: readonly string[] = []): DetectorInput => ({
  ...input,
  fair_rules: { files },
});
const alt = (lang: string, path: string): HreflangLink => ({ lang, href: u(path) });

const cluster = (pages: Record<string, HreflangLink[]>, extra: PageSpec[] = []): DetectorInput =>
  site([
    { path: '/', links: Object.keys(pages) },
    ...Object.entries(pages).map(([path, hreflang]) => ({ path, facts: { hreflang } })),
    ...extra,
  ]);
const only = (input: DetectorInput) => {
  const out = detectHreflangGaps(input);
  expect(out).toHaveLength(1);
  return out[0]!;
};

describe('the hreflang tiers (B1)', () => {
  it('give every hreflang condition a tier, as the issue lists them', () => {
    expect(Object.keys(HREFLANG_TIER).sort()).toEqual(
      CONDITIONS.filter((c) => c.startsWith('hreflang_')).sort(),
    );
    expect(HREFLANG_TIER).toEqual({
      hreflang_missing_return: 'error',
      hreflang_alternate_redirects: 'error',
      hreflang_alternate_gone: 'error',
      hreflang_invalid_code: 'error',
      hreflang_missing_self: 'warning',
      hreflang_missing_x_default: 'notice',
    });
    expect(hasHreflangError(['hreflang_missing_self', 'hreflang_missing_x_default'])).toBe(false);
    expect(hasHreflangError(['hreflang_missing_self', 'hreflang_invalid_code'])).toBe(true);
    expect(hasHreflangError(['canonical_target_gone'])).toBe(false);
  });

  it('a cluster with no x-default alone is still detected, on both pages, with no error', () => {
    const pair = [alt('en', '/en'), alt('fr', '/fr')];
    const d = only(fair(cluster({ '/en': pair, '/fr': pair })));
    expect(d).toMatchObject({
      state: 'detected',
      conditions: ['hreflang_missing_x_default'],
      affected_urls: [u('/en'), u('/fr')],
    });
    expect(hasHreflangError(d.conditions)).toBe(false);
  });

  it('a page missing its self-reference alone is still detected, with no error', () => {
    const d = only(
      fair(
        cluster({
          '/en': [alt('en', '/en'), alt('fr', '/fr'), alt('x-default', '/en')],
          '/fr': [alt('en', '/en'), alt('x-default', '/en')],
        }),
      ),
    );
    expect(d).toMatchObject({ state: 'detected', affected_urls: [u('/fr')] });
    expect(hasHreflangError(d.conditions)).toBe(false);
  });

  it.each([
    ['a missing return', { '/de': [alt('de', '/de'), alt('x-default', '/de')] }, []],
    ['a gone alternate', {}, [{ path: '/de', status: 410 }]],
    ['a redirecting alternate', {}, [{ path: '/de', status: 301 }]],
  ] as [string, Record<string, HreflangLink[]>, PageSpec[]][])(
    'a cluster with %s has an error',
    (_name, more, extra) => {
      const en = [alt('en', '/en'), alt('de', '/de'), alt('x-default', '/en')];
      const d = only(fair(cluster({ '/en': en, ...more }, extra)));
      expect(hasHreflangError(d.conditions)).toBe(true);
    },
  );

  it('the record is the same with the fair rules and without: the grade reads the tier', () => {
    const input = cluster({
      '/en': [alt('en-UK', '/en'), alt('fr', '/fr')],
      '/fr': [alt('en', '/en'), alt('fr', '/fr')],
    });
    expect(only(fair(input))).toEqual(only(input));
  });
});

describe('the files canonical_mismatch skips (B3)', () => {
  /** Each path answers 200 as HTML and declares /gone, which answers 404: a fault on every one. */
  const broken = (paths: string[]) =>
    site([
      { path: '/', links: paths, facts: { canonical: { href: u('/') } } },
      ...paths.map((path) => ({ path, facts: { canonical: { href: u('/gone') } } })),
      { path: '/gone', status: 404 },
    ]);
  const recorded = (input: DetectorInput) =>
    detectCanonicalMismatch(input)
      .filter((d) => d.state === 'detected')
      .map((d) => d.key.replace(`canonical:${u('')}`, ''))
      .sort();

  it('a URL with a file’s extension gets no record, and a page beside it keeps its own', () => {
    const input = broken(['/guide', '/llms.txt', '/feed.xml', '/data.JSON', '/a/brochure.pdf']);
    expect(recorded(fair(input))).toEqual(['/guide']);
    expect(recorded(input)).toHaveLength(5);
  });

  it('a URL the declarations step asked for gets no record, whatever its name', () => {
    const input = broken(['/.well-known/mcp', '/guide']);
    expect(recorded(fair(input))).toEqual(['/.well-known/mcp', '/guide']);
    expect(recorded(fair(input, [u('/.well-known/mcp')]))).toEqual(['/guide']);
  });

  it('reads the extension from the path’s last segment only', () => {
    for (const path of ['/llms.txt', '/a.b/feed.xml', '/x.PDF', '/file.pdf?v=2'])
      expect(hasNonPageExtension(u(path)), path).toBe(true);
    for (const path of [
      '/wiki/Node.js',
      '/docs/v1.2',
      '/release.xml/notes',
      '/about.html',
      '/page.php',
      '/find?q=a.txt',
      '/.txt',
      '',
    ])
      expect(hasNonPageExtension(u(path)), path).toBe(false);
    expect(hasNonPageExtension('not a url')).toBe(false);
    for (const page of ['html', 'htm', 'php', 'aspx', 'jsp', 'js'])
      expect(NON_PAGE_EXTENSIONS.has(page), page).toBe(false);
  });
});
