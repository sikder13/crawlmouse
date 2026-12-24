/**
 * The indexing rows (issue #532): each check on a page that should pass and a page that should fail,
 * and on a record that did not measure it.
 */
import type { Check, FixtureDataset, PageResult } from '@crawlmouse/types/v2';
import { describe, expect, it } from 'vitest';
import { FIXTURE_NAMES } from '../../fixtures';
import { indexingView, NOTHING_TO_DO, type IndexingCheckKey } from './indexing';
import { edited, FIRST_AUDIT } from './test-helpers';

type Indexing = NonNullable<NonNullable<Check['coverage']>['indexing']>;

const HOST = 'https://example-outfitter.com';
const NONE = { count: 0, urls: [] };
const FACTS: Indexing = {
  sitemap_urls: 1,
  sitemap_disallowed: NONE,
  noindex_read: 2,
  noindex_listed: NONE,
};

/** The bad site's check holding `page` alone, a sound sitemap page but for `over`, and `facts`. */
function rowsOf(over: Partial<PageResult> = {}, facts: Partial<Indexing> | null = {}) {
  const { d, check } = edited('bad-site', (c) => {
    c.coverage!.indexing = facts === null ? undefined : { ...FACTS, ...facts };
  });
  const sound = d.page_results.find((p) => p.url === `${HOST}/collections/tents`)!;
  const view = indexingView(check, [{ ...sound, found_via: 'sitemap', ...over }]);
  return (key: IndexingCheckKey) => view.rows.find((r) => r.key === key)!;
}

const fixtureView = (name: (typeof FIXTURE_NAMES)[number]) => {
  const { d, check } = edited(name);
  return indexingView(
    check,
    (d as FixtureDataset).page_results.filter((p) => p.check_id === FIRST_AUDIT[name]),
  );
};

describe('a sound page passes every check', () => {
  it('and each row says so with nothing to do', () => {
    const row = rowsOf();
    for (const key of ['robots', 'noindex', 'sitemap', 'answers', 'canonical'] as const) {
      expect(row(key).status, key).toEqual({ state: 'ok', label: 'Passes' });
      expect(row(key).next, key).toBe(NOTHING_TO_DO);
      expect(row(key).pages, key).toBeNull();
    }
  });
});

describe('robots.txt lets search engines in', () => {
  const says = (google: string, bing: string) =>
    [
      { ua: 'Googlebot', verdict: google },
      { ua: 'Bingbot', verdict: bing },
    ] as PageResult['robots_search'];

  it('passes a page robots.txt allows to both engines', () => {
    expect(rowsOf()('robots').found).toBe('robots.txt allows Bingbot and Googlebot on 1 page.');
  });

  it('fails a page robots.txt keeps one engine from, and names the engine and the page', () => {
    const r = rowsOf({ robots_search: says('disallowed_by_robots', 'allowed') })('robots');
    expect(r.status.state).toBe('bad');
    expect(r.found).toBe('robots.txt keeps Googlebot from 1 page.');
    expect(r.pages).toBe('/collections/tents');
    expect(r.next).toContain('Remove the Disallow rule');
  });

  it('fails a sitemap URL the crawl was kept from too', () => {
    const r = rowsOf({}, { sitemap_disallowed: { count: 1, urls: [`${HOST}/private`] } })('robots');
    expect(r.status.state).toBe('bad');
    expect(r.found).toBe('The sitemap lists 1 page that robots.txt keeps a search engine from.');
    expect(r.pages).toBe('/private');
  });

  it('does not fail a utility page the sitemap does not list', () => {
    const cart = {
      kind: 'utility',
      found_via: 'link',
      robots_search: says('disallowed_by_robots', 'disallowed_by_robots'),
    } as const;
    expect(rowsOf(cart)('robots').status.state).toBe('unverified');
    expect(rowsOf({ ...cart, found_via: 'sitemap' })('robots').status.state).toBe('bad');
  });

  it('does not pass a page when one engine’s verdict was not read', () => {
    expect(rowsOf({ robots_search: says('allowed', 'not_measured') })('robots').status.state).toBe(
      'unverified',
    );
  });
});

describe('pages you list allow indexing', () => {
  it('passes when no listed page says noindex', () => {
    expect(rowsOf()('noindex').found).toBe(
      'No noindex on the 2 pages read from the homepage and the sitemap.',
    );
  });

  it('fails a listed page that says noindex, and names it', () => {
    const r = rowsOf({}, { noindex_listed: { count: 1, urls: [`${HOST}/a?b=1`] } })('noindex');
    expect(r.status.state).toBe('bad');
    expect(r.found).toMatch(/^1 of 2 pages read .* says noindex/);
    expect(r.pages).toBe('/a?b=1');
    expect(r.next).toContain('Remove noindex');
  });

  it('names three pages and says how many more there are', () => {
    const urls = ['a', 'b', 'c', 'd'].map((p) => `${HOST}/${p}`);
    const r = rowsOf({}, { noindex_read: 20, noindex_listed: { count: 12, urls } })('noindex');
    expect(r.pages).toBe('/a, /b, /c and 9 more');
  });

  it('is not measured on a check stored without the facts, or with no page read', () => {
    expect(rowsOf({}, null)('noindex').status.state).toBe('unverified');
    expect(rowsOf({}, { noindex_read: 0 })('noindex').status.state).toBe('unverified');
  });
});

describe('a sitemap lists your pages', () => {
  it('passes when the sitemap gave the audit an address', () => {
    expect(rowsOf()('sitemap').found).toBe('The sitemap gave this audit 1 address.');
    expect(rowsOf({}, null)('sitemap').found).toBe('The audit read 1 page that the sitemap lists.');
  });

  it('asks for a sitemap when it gave none', () => {
    const r = rowsOf({ found_via: 'link' }, { sitemap_urls: 0 })('sitemap');
    expect(r.status.state).toBe('warn');
    expect(r.next).toContain('Publish a sitemap');
  });

  it('is not measured when neither the check nor a page row says', () => {
    expect(rowsOf({ found_via: 'link' }, null)('sitemap').status.state).toBe('unverified');
  });
});

describe('sitemap addresses open a page', () => {
  it('passes one that answers 200 at its own address', () => {
    expect(rowsOf()('answers').found).toBe('1 sitemap page read, none missing or redirected.');
  });

  it.each([404, 410])('fails one that answers %d', (status_code) => {
    const r = rowsOf({ status_code })('answers');
    expect(r.status.state).toBe('bad');
    expect(r.found).toBe('Of 1 sitemap page read, 1 is missing (404 or 410).');
    expect(r.pages).toBe('/collections/tents');
  });

  it('asks about one that redirects to another page', () => {
    const r = rowsOf({
      final_url: `${HOST}/tents`,
      redirect: {
        hops: [{ from: `${HOST}/collections/tents`, status: 301, location: `${HOST}/tents` }],
        loop: false,
      },
    })('answers');
    expect(r.status.state).toBe('warn');
    expect(r.found).toBe('Of 1 sitemap page read, 1 redirects.');
  });

  it('does not judge a page that refused our crawler, or one the sitemap does not list', () => {
    expect(rowsOf({ status_code: 503 })('answers').status.state).toBe('unverified');
    expect(rowsOf({ status_code: 404, found_via: 'link' })('answers').status.state).toBe(
      'unverified',
    );
  });
});

describe('sitemap pages are their own canonical', () => {
  const canonical = (url: string | null) => ({ canonical_declared: { href: url, url } });

  it('passes a page naming itself, and one naming none', () => {
    expect(rowsOf()('canonical').status.state).toBe('ok');
    expect(rowsOf(canonical(null))('canonical').status.state).toBe('ok');
  });

  it('asks about a page that names another address', () => {
    const r = rowsOf(canonical(`${HOST}/collections/shelters`))('canonical');
    expect(r.status.state).toBe('warn');
    expect(r.found).toMatch(/^1 of 1 sitemap page read names another address as canonical/);
    expect(r.pages).toBe('/collections/tents');
  });

  it('is not measured when the canonical was not read', () => {
    expect(rowsOf({ canonical_declared: null })('canonical').status.state).toBe('unverified');
  });
});

describe('what the rows claim', () => {
  it.each(FIXTURE_NAMES)('claims no Search Console data and no indexed page on %s', (name) => {
    const v = fixtureView(name);
    expect(v.sub).toContain('It does not show whether a search engine has indexed a page.');
    const rows = JSON.stringify(v.rows);
    expect(rows).not.toMatch(/search console/i);
    expect(rows).not.toMatch(/\bindexed\b|\bimpressions?\b|\bclicks?\b/i);
  });

  it('gives every row that does not pass a next step', () => {
    for (const name of FIXTURE_NAMES) {
      for (const r of fixtureView(name).rows) {
        expect(r.next === NOTHING_TO_DO, `${name} ${r.key}`).toBe(r.status.state === 'ok');
      }
    }
  });

  it('reads the bad site’s stored record', () => {
    expect(fixtureView('bad-site').rows.map((r) => [r.key, r.status.label, r.found])).toEqual([
      ['robots', 'Passes', 'robots.txt allows Bingbot and Googlebot on 16 pages.'],
      ['noindex', 'Not measured', 'This audit did not record noindex.'],
      ['sitemap', 'Passes', 'The audit read 7 pages that the sitemap lists.'],
      ['answers', 'Passes', '7 sitemap pages read, none missing or redirected.'],
      ['canonical', 'Passes', '7 sitemap pages read, none naming another address as canonical.'],
    ]);
  });
});
