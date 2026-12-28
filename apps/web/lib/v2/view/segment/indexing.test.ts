/**
 * The indexing rows (issue #532): each check on a page that should pass and a page that should fail,
 * and on a record that did not measure it.
 */
import type { Check, FixtureDataset, PageResult } from '@crawlmouse/types/v2';
import { describe, expect, it } from 'vitest';
import { FIXTURE_NAMES } from '../../fixtures';
import { CHECKS } from '../../recordings';
import { wholeRecord } from '../../whole-record';
import {
  INDEXING_CLEAR,
  INDEXING_HEADING,
  indexingView,
  NOTHING_TO_DO,
  SITEMAP_SHARE,
  type IndexingCheckKey,
} from './indexing';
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

/** The bad site's sound sitemap page. */
const SOUND = edited('bad-site').d.page_results.find((p) => p.url === `${HOST}/collections/tents`)!;

/** The view of the bad site's check with `facts`, holding `pages`. */
function viewOf(pages: PageResult[], facts: Partial<Indexing> | null = {}) {
  const { check } = edited('bad-site', (c) => {
    c.coverage!.indexing = facts === null ? undefined : { ...FACTS, ...facts };
  });
  return indexingView(check, pages);
}

/** The bad site's check holding `page` alone, a sound sitemap page but for `over`, and `facts`. */
function rowsOf(over: Partial<PageResult> = {}, facts: Partial<Indexing> | null = {}) {
  const view = viewOf([{ ...SOUND, found_via: 'sitemap', ...over }], facts);
  return (key: IndexingCheckKey) => view.rows.find((r) => r.key === key)!;
}

const fixtureView = (name: (typeof FIXTURE_NAMES)[number]) => {
  const { d, check } = edited(name);
  const whole: FixtureDataset = wholeRecord(d, FIRST_AUDIT[name]);
  return indexingView(
    check,
    whole.page_results.filter((p) => p.check_id === FIRST_AUDIT[name]),
  );
};

describe('a sound page passes every check', () => {
  it('and the view says there is nothing to do once, not on each row', () => {
    const view = viewOf([{ ...SOUND, found_via: 'sitemap' }]);
    expect(view.heading).toBe(INDEXING_CLEAR);
    expect(view.summary).toBe(NOTHING_TO_DO);
    for (const r of view.rows) {
      expect(r.status, r.key).toEqual({ state: 'ok', label: 'Passes' });
      expect([r.next, r.pages, r.leftOut], r.key).toEqual([null, null, null]);
    }
  });

  it.each([
    ['a finding', { noindex_listed: { count: 1, urls: [`${HOST}/a`] } }],
    ['a check not measured', null],
  ])('but with %s the heading asks and there is no summary', (_, facts) => {
    const view = viewOf([{ ...SOUND, found_via: 'sitemap' }], facts);
    expect(view.heading).toBe(INDEXING_HEADING);
    expect(view.summary).toBeNull();
  });
});

describe('robots.txt lets search engines in', () => {
  const says = (google: string, bing: string) =>
    [
      { ua: 'Googlebot', verdict: google },
      { ua: 'Bingbot', verdict: bing },
    ] as PageResult['robots_search'];

  it('passes a page robots.txt allows to both engines', () => {
    expect(rowsOf()('robots').found).toBe(
      'robots.txt allows Bingbot and Googlebot on 1 of 1 page read.',
    );
  });

  it('fails a page robots.txt keeps one engine from, and names the engine and the page', () => {
    const r = rowsOf({ robots_search: says('disallowed_by_robots', 'allowed') })('robots');
    expect(r.status.state).toBe('bad');
    expect(r.found).toBe('robots.txt keeps Googlebot from 1 of 1 page read.');
    expect(r.pages).toBe('/collections/tents');
    expect(r.next).toContain('Remove the Disallow rule');
  });

  it('fails a sitemap URL the crawl was kept from too', () => {
    const r = rowsOf(
      {},
      { sitemap_urls: 9, sitemap_disallowed: { count: 1, urls: [`${HOST}/private`] } },
    )('robots');
    expect(r.status.state).toBe('bad');
    expect(r.found).toBe(
      'Of 9 sitemap addresses, robots.txt keeps 1 from a search engine and from this audit.',
    );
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

  it('says how many of the pages it could not tell of', () => {
    const partly = { ...SOUND, robots_search: says('allowed', 'not_measured') };
    const row = viewOf([SOUND, SOUND, partly]).rows.find((r) => r.key === 'robots')!;
    expect(row.status.state).toBe('ok');
    expect(row.found).toBe(
      'robots.txt allows Bingbot and Googlebot on 2 of 3 pages read. Its answer for the other 1 was not read in full.',
    );
  });

  it('does not pass a page when one engine’s verdict was not read', () => {
    expect(rowsOf({ robots_search: says('allowed', 'not_measured') })('robots').status.state).toBe(
      'unverified',
    );
  });
});

describe('pages you list allow indexing', () => {
  it('passes when no listed page says noindex', () => {
    expect(rowsOf()('noindex').found).toBe('0 of 2 homepage and sitemap pages read say noindex.');
  });

  it('fails a listed page that says noindex, and names it', () => {
    const r = rowsOf({}, { noindex_listed: { count: 1, urls: [`${HOST}/a?b=1`] } })('noindex');
    expect(r.status.state).toBe('bad');
    expect(r.found).toMatch(/^1 of 2 homepage and sitemap pages read says noindex/);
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

  it('gives a step to take by hand then, and does not promise another audit will measure it', () => {
    for (const facts of [null, { noindex_read: 0 }]) {
      const { next } = rowsOf({}, facts)('noindex');
      expect(next).toMatch(/^(On the pages you want found, look for|Check that)/);
      expect(next).not.toMatch(/audit/i);
    }
  });
});

describe('a sitemap lists your pages', () => {
  /** `listed` of `total` crawled pages in the sitemap; the rest are /left-0, /left-1, … */
  const sitemap = (listed: number, total: number, facts: Partial<Indexing> | null = {}) =>
    viewOf(
      Array.from(
        { length: total },
        (_, i): PageResult =>
          i < listed
            ? { ...SOUND, url: `${HOST}/in-${i}`, found_via: 'sitemap' }
            : { ...SOUND, url: `${HOST}/left-${i - listed}`, found_via: 'link' },
      ),
      facts,
    ).rows.find((r) => r.key === 'sitemap')!;

  it('passes only above the stated share of the pages crawled', () => {
    expect(SITEMAP_SHARE).toBe(0.8);
    const above = sitemap(81, 100);
    expect(above.status.state).toBe('ok');
    expect(above.found).toBe('81 of 100 crawled pages are in the sitemap.');
    expect(above.leftOut).toBeNull();
    const at = sitemap(80, 100);
    expect(at.status).toEqual({ state: 'warn', label: 'worth checking' });
    expect(sitemap(0, 100).status).toEqual(at.status);
    expect(at.found).toBe(
      '80 of 100 crawled pages are in the sitemap. This check passes above 80%.',
    );
    expect(at.next).toContain('Add the pages you want found to the sitemap.');
  });

  it('links the pages left out: ten, then the rest behind the disclosure', () => {
    expect(sitemap(1, 3).leftOut).toEqual({
      shown: [
        { path: '/left-0', href: `${HOST}/left-0` },
        { path: '/left-1', href: `${HOST}/left-1` },
      ],
      rest: [],
      more: null,
      unlisted: null,
    });
    const many = sitemap(0, 14).leftOut!;
    expect(many.shown).toHaveLength(10);
    expect(many.rest.map((l) => l.path)).toEqual(['/left-10', '/left-11', '/left-12', '/left-13']);
    expect(many.more).toBe('and 4 more');
    expect(many.unlisted).toBeNull();
  });

  it('lists 100 at most, and says how many there are', () => {
    const huge = sitemap(0, 1250).leftOut!;
    expect(huge.shown.length + huge.rest.length).toBe(100);
    expect(huge.more).toBe('and 1,240 more');
    expect(huge.unlisted).toBe('The first 100 of 1,250 are listed.');
  });

  it('lists a content page that opens before one that does not belong in a sitemap', () => {
    const page = (path: string, over: Partial<PageResult>): PageResult => ({
      ...SOUND,
      url: `${HOST}${path}`,
      found_via: 'link',
      ...over,
    });
    const view = viewOf([
      page('/gone', { status_code: 404 }),
      page('/cart', { kind: 'utility' }),
      page('/guide', {}),
    ]);
    const { shown } = view.rows.find((r) => r.key === 'sitemap')!.leftOut!;
    expect(shown.map((l) => l.path)).toEqual(['/guide', '/gone', '/cart']);
  });

  it('asks for a sitemap when it gave none', () => {
    const r = sitemap(0, 2, { sitemap_urls: 0 });
    expect(r.status.state).toBe('warn');
    expect(r.found).toContain('0 of 2 crawled pages are in the sitemap.');
    expect(r.found).toContain('The audit read no address on this host from a sitemap.');
    expect(r.next).toContain('Publish a sitemap');
  });

  it('counts the same on a check stored before the facts, and is not measured with no page', () => {
    expect(sitemap(9, 10, null).found).toBe('9 of 10 crawled pages are in the sitemap.');
    expect(sitemap(0, 0).status.state).toBe('unverified');
  });
});

describe('sitemap addresses open a page', () => {
  it('passes one that answers 200 at its own address', () => {
    expect(rowsOf()('answers').found).toBe('0 of 1 sitemap page read are missing or redirected.');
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
        expect(r.next === null, `${name} ${r.key}`).toBe(r.status.state === 'ok');
      }
    }
  });

  it('reads the bad site’s whole record: its counts are out of the 214 pages crawled', () => {
    const view = fixtureView('bad-site');
    expect(view.rows.map((r) => [r.key, r.status.label, r.found])).toEqual([
      ['robots', 'Passes', 'robots.txt allows Bingbot and Googlebot on 214 of 214 pages read.'],
      ['noindex', 'Not measured', 'This audit did not record noindex.'],
      ['sitemap', 'Passes', '201 of 214 crawled pages are in the sitemap.'],
      ['answers', 'Passes', '0 of 201 sitemap pages read are missing or redirected.'],
      ['canonical', 'Passes', '0 of 201 sitemap pages read name another address as canonical.'],
    ]);
  });

  it('finds nothing on the clean site, whose stored facts agree with its page rows', () => {
    const view = fixtureView('clean-site');
    expect([view.heading, view.summary]).toEqual([INDEXING_CLEAR, NOTHING_TO_DO]);
    const { d, check } = edited('clean-site');
    const listed = wholeRecord(d, CHECKS.cleanFirstAudit).page_results.filter(
      (p) => p.check_id === CHECKS.cleanFirstAudit && p.found_via === 'sitemap',
    ).length;
    expect(check.coverage!.indexing!.sitemap_urls).toBe(listed);
    expect(check.coverage!.indexing!.noindex_read).toBe(listed + 1);
  });
});
