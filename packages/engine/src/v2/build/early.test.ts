/**
 * The fixes one crawl batch already shows. Held to the recorded site's built check: a fix the waiting
 * screen names early is one the result then lists, under the same fingerprint and the same title.
 */
import type { CrawlBatchResult, CrawlPage, LinkEdge } from '@crawlmouse/types/v2';
import { describe, expect, it } from 'vitest';
import { readRecorded, recordedBuild } from '../../../fixtures/v2/build/recorded.js';
import { buildCheck } from './index.js';
import { earlyFindings } from './early.js';

const crawls = readRecorded('batches').filter((b): b is CrawlBatchResult => b.kind === 'crawl');
const ROW = crawls[0]!.pages.find((p) => p.outcome === 'fetched' && p.status_code === 200)!;
const ORIGIN = 'https://early.test';

/** A page that answered 200 at its own URL and declares no canonical, unless `over` says otherwise. */
const page = (path: string, over: Partial<CrawlPage> = {}): CrawlPage => ({
  ...ROW,
  url: `${ORIGIN}${path}`,
  final_url: `${ORIGIN}${path}`,
  redirect: { hops: [], loop: false },
  canonical_declared: { href: null, url: null },
  hreflang: { links: [], complete: true },
  ...over,
});
const link = (from: string, to: string): LinkEdge => ({
  check_id: ROW.check_id,
  from_url: `${ORIGIN}${from}`,
  to_url: `${ORIGIN}${to}`,
  anchor_text: 'a link',
  is_generic_anchor: false,
  js_only: false,
});
const canonicalTo = (url: string) => ({ canonical_declared: { href: url, url } });
const hop = (from: string, to: string) => ({
  from: `${ORIGIN}${from}`,
  status: 301 as const,
  location: `${ORIGIN}${to}`,
});
const titles = (pages: CrawlPage[], link_edges: LinkEdge[] = []) =>
  earlyFindings({ pages, link_edges }).map((f) => f.title);

describe('earlyFindings on the recorded site', () => {
  const fixes = new Map(buildCheck(recordedBuild()).fixes.map((f) => [f.fingerprint, f]));

  it('finds something in the crawl batches, before any test, render or grade', () => {
    expect(crawls.flatMap((b) => earlyFindings(b)).length).toBeGreaterThan(0);
  });

  it('names only fixes the built check lists, with the title and the section it gives them', () => {
    for (const early of crawls.flatMap((b) => earlyFindings(b))) {
      const fix = fixes.get(early.fingerprint);
      expect(fix, early.title).toBeDefined();
      expect([early.title, early.section]).toEqual([fix!.title, fix!.section]);
      expect(early.affected_pages).toBeGreaterThan(0);
      expect(early.affected_pages).toBeLessThanOrEqual(fix!.affected_pages);
    }
  });
});

describe('earlyFindings on one batch', () => {
  it('a clean batch, and an empty one, show nothing', () => {
    expect(titles([page('/a'), page('/b')], [link('/a', '/b')])).toEqual([]);
    expect(titles([])).toEqual([]);
  });

  it('a canonical on another host is a fix, from the page alone', () => {
    expect(titles([page('/a', canonicalTo('https://other.test/a'))])).toEqual([
      `Correct the canonical of ${ORIGIN}/a`,
    ]);
  });

  it('a canonical whose target this batch did not read is not called wrong', () => {
    expect(titles([page('/a', canonicalTo(`${ORIGIN}/elsewhere`))])).toEqual([]);
  });

  it('a link through two redirects is a fix, through one is not, and a loop is named as a loop', () => {
    const redirected = (hops: CrawlPage['redirect']) => [
      page('/a'),
      page('/old', { final_url: `${ORIGIN}/new`, redirect: hops }),
    ];
    const edges = [link('/a', '/old')];
    expect(
      titles(redirected({ hops: [hop('/old', '/mid'), hop('/mid', '/new')], loop: false }), edges),
    ).toEqual([`Link straight to where ${ORIGIN}/old redirects`]);
    expect(titles(redirected({ hops: [hop('/old', '/new')], loop: false }), edges)).toEqual([]);
    expect(titles(redirected({ hops: [hop('/old', '/old')], loop: true }), edges)).toEqual([
      `Break the redirect loop at ${ORIGIN}/old`,
    ]);
  });

  it('puts the fix about the most pages first', () => {
    const chain = { hops: [hop('/old', '/mid'), hop('/mid', '/new')], loop: false };
    const got = titles(
      [
        page('/a', canonicalTo('https://other.test/a')),
        page('/b'),
        page('/old', { final_url: `${ORIGIN}/new`, redirect: chain }),
      ],
      [link('/a', '/old'), link('/b', '/old')],
    );
    expect(got).toEqual([
      `Link straight to where ${ORIGIN}/old redirects`,
      `Correct the canonical of ${ORIGIN}/a`,
    ]);
  });

  it('reads past rows the detectors would refuse: repeats, no status, crawled and disallowed', () => {
    const wrong = page('/a', canonicalTo('https://other.test/a'));
    const blocked = page('/a', { outcome: 'robots_disallowed', status_code: null });
    const noStatus = page('/c', { status_code: null });
    expect(titles([wrong, wrong, blocked, blocked, noStatus])).toEqual([
      `Correct the canonical of ${ORIGIN}/a`,
    ]);
  });
});
