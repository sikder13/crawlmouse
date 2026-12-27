/**
 * The planners on hand-built crawls, one rule each, at the inputs where the rule decides: the stage-1
 * page bound when challenged pages share the homepage's template, each stage-2 trigger and pick, and
 * the crawl planner on a stopped redirect and on seeds of another host. plan.property.test.ts holds the
 * bounds over generated sites.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  stoppedAtPageCap,
  type AccessTest,
  type BatchPartialReason,
  type CrawlPage,
  type SiteStopReason,
} from '@crawlmouse/types/v2';
import {
  accessBatch,
  accessRow,
  CHECK,
  crawlBatch,
  crawlRow,
  edge,
  SITE,
  siteStop,
} from '../../../fixtures/v2/build/rows.js';
import { canonicalizeUrl } from '../../url-canonical.js';
import { assemble } from './assemble.js';
import { readBatches } from './batches.js';
import { MAX_TEMPLATE_KEY_LENGTH, MAX_URL_LENGTH } from '../batch-bounds.js';
import {
  answeredAt,
  askedAs,
  nextCrawlBatch,
  sample,
  STAGE1_CHALLENGED,
  STAGE1_MAX_PAGES,
  STAGE2_MAX_PAGES,
} from './plan.js';
import type { Seed } from './types.js';

const HOME = 'https://p.test';
const at = (path: string) => `${HOME}${path}`;

/** A crawl whose homepage links every other page, with access rows when given. */
function assembled(
  rows: CrawlPage[],
  tests: AccessTest[] = [],
  homepage = HOME,
  seeds: Seed[] = [],
) {
  const edges = rows.filter((r) => r.url !== HOME).map((r) => edge(HOME, r.url));
  const batches: unknown[] = [crawlBatch(0, rows, edges)];
  if (tests.length) batches.push(accessBatch(1, tests));
  return assemble(
    {
      check: { id: CHECK, site_id: SITE, page_cap: 500 } as never,
      homepage_url: homepage,
      seeds,
      render: null,
    },
    readBatches(batches, { id: CHECK, site_id: SITE }, 'unreleased'),
  );
}

const ok = (path: string) => crawlRow({ url: at(path), outcome: 'fetched', status: 200 });
const challenged = (path: string) =>
  crawlRow({
    url: canonicalizeUrl(at(path)),
    outcome: 'fetched',
    status: 200,
    response: 'challenged',
  });

describe('stage 1', () => {
  it(`holds ${STAGE1_MAX_PAGES} pages when challenged pages share the homepage's template`, () => {
    // A template key leaves the query out, so /?a=1 and /?b=1 are the homepage's template.
    const rows = [
      crawlRow({ url: HOME, outcome: 'fetched', status: 200 }),
      challenged('/?a=1'),
      challenged('/?b=1'),
      challenged('/?c=1'),
      ...Array.from({ length: 30 }, (_, i) => ok(`/t${i}/page-one`)),
    ];
    const s = sample(assembled(rows));
    expect(s.stage1).toHaveLength(STAGE1_MAX_PAGES);
    expect(s.stage1.filter((p) => p.picked_for === 'challenged')).toHaveLength(STAGE1_CHALLENGED);
  });
});

describe('stage 1 bounds', () => {
  // An access batch's template keys are bounded by the worker (invalid_body past it); a crawler trap
  // (/a/b/a/b/…) gives a key per depth, each longer than the last.
  // A row made on a short URL and then given a long one: the fixture's title is `Page <url>`, which a
  // URL this long would push past the title's own bound.
  const longRow = (path: string, challengedRow = false) => ({
    ...(challengedRow ? challenged('/trap') : ok('/trap')),
    url: at(path),
    final_url: at(path),
  });
  /** A path whose template key is `length` characters: `/a` segments, and one `/bb` for an odd length. */
  const keyed = (length: number) =>
    `${'/a'.repeat(Math.floor(length / 2) - (length % 2))}${length % 2 ? '/bb' : ''}`;

  it('samples a page whose template key is at the worker’s limit, and none past it', () => {
    const rows = [ok(''), ok('/plain/page'), longRow(keyed(MAX_TEMPLATE_KEY_LENGTH))];
    const at_limit = assembled(rows);
    const page = at_limit.pages.find((p) => p.url === at(keyed(MAX_TEMPLATE_KEY_LENGTH)))!;
    expect(page.template_key.length).toBe(MAX_TEMPLATE_KEY_LENGTH);
    expect(sample(at_limit).stage1.map((p) => p.url)).toContain(page.url);

    const past = assembled([
      ok(''),
      ok('/plain/page'),
      longRow(keyed(MAX_TEMPLATE_KEY_LENGTH + 1)),
    ]);
    const over = past.pages.find((p) => p.url === at(keyed(MAX_TEMPLATE_KEY_LENGTH + 1)))!;
    expect(over.template_key.length).toBe(MAX_TEMPLATE_KEY_LENGTH + 1);
    expect(sample(past).stage1.map((p) => p.url)).not.toContain(over.url);
    expect(sample(past).stage1.map((p) => p.url)).toContain(at('/plain/page'));
  });

  it('samples no challenged page whose template key is past the worker’s limit', () => {
    const path = keyed(MAX_TEMPLATE_KEY_LENGTH + 1);
    const a = assembled([ok(''), ok('/plain/page'), longRow(path, true)]);
    expect(a.pages.find((p) => p.url === at(path))!.template_key.length).toBe(
      MAX_TEMPLATE_KEY_LENGTH + 1,
    );
    expect(sample(a).stage1.map((p) => p.url)).not.toContain(at(path));
  });
});

describe('stage 2', () => {
  const site = [
    crawlRow({ url: HOME, outcome: 'fetched', status: 200 }),
    ...Array.from({ length: 8 }, (_, i) => ok(`/a/page-${i}`)),
  ];
  let id = 0;
  const rowsFor = (
    urls: string[],
    control: (u: string) => AccessTest['verdict'],
    crawler: (u: string) => AccessTest['verdict'],
  ) =>
    urls.flatMap((u) => [
      accessRow(++id, u, null, control(u), 'control'),
      accessRow(++id, u, 'OAI-SearchBot', crawler(u)),
    ]);
  const stage1 = sample(assembled(site)).stage1.map((p) => p.url);

  it('is not needed when every stage-1 verdict matches the homepage and every control is served', () => {
    const s = sample(
      assembled(
        site,
        rowsFor(
          stage1,
          () => 'allowed',
          () => 'allowed',
        ),
      ),
    );
    expect(s.stage2_needed).toBe(false);
  });

  it('is needed when a browser control was not served on a stage-1 page', () => {
    const refused = stage1.find((u) => u !== HOME)!;
    const s = sample(
      assembled(
        site,
        rowsFor(
          stage1,
          (u) => (u === refused ? 'rate_limited' : 'allowed'),
          () => 'allowed',
        ),
      ),
    );
    expect(s.stage2_needed).toBe(true);
  });

  // A page the batch's budget ended before: the worker writes its crawler rows with no request in them
  // (no response, no timing) and no control row (packages/worker/src/batch/access.ts).
  const cutRow = (u: string): AccessTest => ({
    ...accessRow(++id, u, 'OAI-SearchBot', 'not_measured'),
    raw_status: null,
    timing: null,
  });
  const askedRow = (u: string): AccessTest => ({
    ...accessRow(++id, u, 'OAI-SearchBot', 'not_measured'),
    raw_status: null,
    timing: { dns_ms: null, connect_ms: null, ttfb_ms: null, total_ms: 30_000 },
  });
  const served = (urls: string[]) =>
    rowsFor(
      urls,
      () => 'allowed',
      () => 'allowed',
    );
  const last = stage1.at(-1)!;
  const rest = stage1.slice(0, -1);

  it('is not needed for a page the batch had no budget left to ask for', () => {
    expect(sample(assembled(site, [...served(rest), cutRow(last)])).stage2_needed).toBe(false);
  });

  it('is not needed, and is decided, when the budget was spent before any page', () => {
    expect(sample(assembled(site, stage1.map(cutRow))).stage2_needed).toBe(false);
  });

  it('is needed for a verdict that differs and has no response on its row', () => {
    const refused = { ...cutRow(last), verdict: 'refused_unverified' as const };
    expect(sample(assembled(site, [...served(rest), refused])).stage2_needed).toBe(true);
  });

  it('is needed for a page that was asked for and gave nothing to decide from', () => {
    expect(sample(assembled(site, [...served(rest), askedRow(last)])).stage2_needed).toBe(true);
  });

  it('is needed for a crawler refused on one page, with another page cut by the budget', () => {
    const wide = [
      crawlRow({ url: HOME, outcome: 'fetched', status: 200 }),
      ...['/a/page-one', '/b/page-one', '/c/page-one'].map(ok),
    ];
    const [home, refused, plain, cut] = sample(assembled(wide)).stage1.map((p) => p.url);
    const rows = [
      ...served([home!, plain!]),
      ...rowsFor(
        [refused!],
        () => 'allowed',
        () => 'rate_limited',
      ),
      cutRow(cut!),
    ];
    expect(sample(assembled(wide, rows)).stage2_needed).toBe(true);
  });

  // The request in flight when the time budget ended, as a worker release before S-511 stored it: its
  // deadline was cut to what the batch had left, so it failed with timing and no status.
  const AT_END = '2026-11-30T07:06:53.949Z';
  const late = (t: AccessTest): AccessTest => ({ ...t, tested_at: AT_END });
  const wideSite = [
    crawlRow({ url: HOME, outcome: 'fetched', status: 200 }),
    ...['/a/page-one', '/b/page-one', '/c/page-one'].map(ok),
  ];
  const [w0, w1, w2, w3] = sample(assembled(wideSite)).stage1.map((p) => p.url) as [
    string,
    string,
    string,
    string,
  ];
  const early = (rows: AccessTest[]) =>
    rows.map((t) => ({ ...t, tested_at: '2026-11-30T07:03:00.000Z' }));
  const needed = (rows: AccessTest[]) => sample(assembled(wideSite, rows)).stage2_needed;

  it('is not needed for the crawler request the end of the time budget cut', () => {
    const control = accessRow(++id, w2, null, 'allowed', 'control');
    expect(needed([...early([...served([w0, w1]), control]), late(askedRow(w2)), cutRow(w3)])).toBe(
      false,
    );
  });

  it('is not needed for the browser control the end of the time budget cut', () => {
    // The crawlers' rows on that page show the control's request, so they carry its moment.
    const control = {
      ...accessRow(++id, w2, null, 'not_measured', 'control'),
      raw_status: null,
    };
    expect(
      needed([
        ...early(served([w0, w1])),
        late(control),
        late(askedRow(w2)),
        { ...cutRow(w3), tested_at: '2026-11-30T07:06:53.966Z' },
      ]),
    ).toBe(false);
  });

  it('is needed for a request that failed before the one the budget cut', () => {
    const failed = { ...askedRow(w1), tested_at: '2026-11-30T07:05:00.000Z' };
    expect(needed([...early(served([w0])), failed, late(askedRow(w2)), cutRow(w3)])).toBe(true);
  });

  it('is needed for a last request that was refused, though the budget ended after it', () => {
    const refused = late(accessRow(++id, w2, 'OAI-SearchBot', 'rate_limited'));
    expect(needed([...early(served([w0, w1])), refused, cutRow(w3)])).toBe(true);
  });

  it('is needed for a last request that failed in a batch that asked for every page', () => {
    expect(needed([...early(served([w0, w1, w2])), late(askedRow(w3))])).toBe(true);
  });

  it('keeps the stage 2 a check had already run on a cut page when this rule shipped', () => {
    const planned = sample(assembled(site, [...served(rest), askedRow(last)])).stage2;
    expect(planned.length).toBeGreaterThan(0);
    const ran = [...served(rest), cutRow(last), ...served([planned[0]!.url])];
    expect(sample(assembled(site, ran)).stage2).toEqual(planned);
    // Not a way in for a stage 2 no rule asked for: nothing was cut here.
    const uncalled = [...served(stage1), ...served([planned[0]!.url])];
    expect(sample(assembled(site, uncalled)).stage2_needed).toBe(false);
  });

  // No homepage among the pages, and four templates, so stage 1 holds four pages.
  const noHome = ['/a/page-one', '/b/page-one', '/c/page-one', '/d/page-one'].map(ok);
  const noHomeStage1 = sample(assembled(noHome)).stage1.map((p) => p.url);

  it('compares with the first stage-1 page when the homepage is not in the sample', () => {
    expect(noHomeStage1).toHaveLength(4);
    expect(noHomeStage1).not.toContain(HOME);
    // Only the last page differs from the first, so the first is what it is compared with.
    const last = noHomeStage1[3]!;
    const s = sample(
      assembled(
        noHome,
        rowsFor(
          noHomeStage1,
          () => 'allowed',
          (u) => (u === last ? 'rate_limited' : 'allowed'),
        ),
      ),
    );
    expect(s.stage2_needed).toBe(true);
  });

  it('compares with the reference page only: one with no verdict for a crawler gives nothing to compare', () => {
    // The reference (the first stage-1 page) has a control row only; the second page differs from
    // the others, which a comparison with any of them would find.
    const tests = noHomeStage1.flatMap((u, k) => [
      accessRow(++id, u, null, 'allowed', 'control'),
      ...(k === 0
        ? []
        : [accessRow(++id, u, 'OAI-SearchBot', k === 1 ? 'rate_limited' : 'allowed')]),
    ]);
    expect(sample(assembled(noHome, tests)).stage2_needed).toBe(false);
  });

  it('picks the hubs by PageRank, then the deepest, then the newest by lastmod', () => {
    // A chain /d/deep-1 -> ... -> /d/deep-5 hangs from the homepage; /n/* carry sitemap dates.
    const deep = Array.from({ length: 12 }, (_, i) => `/d/deep-${i + 1}`);
    const dated = Array.from({ length: 8 }, (_, i) => `/n/news-${i + 1}`);
    const rows = [
      crawlRow({ url: HOME, outcome: 'fetched', status: 200 }),
      ...[...deep, ...dated].map(ok),
    ];
    const edges = [
      edge(HOME, at(deep[0]!)),
      ...deep.slice(1).map((p, i) => edge(at(deep[i]!), at(p))),
      ...dated.map((p) => edge(HOME, at(p))),
    ];
    // Dates out of URL order, so newest-first differs from listing order.
    const seeds: Seed[] = dated.map((p, i) => ({
      url: at(p),
      source: 'sitemap',
      lastmod: `2026-0${1 + ((i * 5) % 8)}-01`,
    }));
    const build = (tests: AccessTest[]) =>
      assemble(
        {
          check: { id: CHECK, site_id: SITE, page_cap: 500 } as never,
          homepage_url: HOME,
          seeds,
          render: null,
        },
        readBatches(
          [crawlBatch(0, rows, edges), ...(tests.length ? [accessBatch(1, tests)] : [])],
          { id: CHECK, site_id: SITE },
          'unreleased',
        ),
      );
    const s1 = sample(build([])).stage1.map((p) => p.url);
    const a = build(
      rowsFor(
        s1,
        () => 'allowed',
        (u) => (u === s1[1] ? 'rate_limited' : 'allowed'),
      ),
    );
    const s = sample(a);
    const why = (reason: string) =>
      s.stage2.filter((p) => p.picked_for === reason).map((p) => p.url);
    const depth = new Map(a.pages.map((p) => [p.url, p.depth]));
    const deepest = why('deepest').map((u) => depth.get(u)!);
    expect(deepest).toEqual([...deepest].sort((x, y) => y - x));
    // Every page picked after them was still there to pick, so none is deeper than the deepest picks.
    const later = s.stage2
      .slice(s.stage2.findIndex((p) => p.picked_for === 'newest'))
      .map((p) => depth.get(p.url) ?? -1);
    expect(Math.min(...deepest)).toBeGreaterThanOrEqual(Math.max(...later));
    const lastmod = new Map(a.pages.map((p) => [p.url, p.sitemap_lastmod]));
    const newest = why('newest').map((u) => lastmod.get(u)!);
    expect(newest).toEqual([...newest].sort().reverse());
    expect(why('deepest').length).toBeGreaterThan(1);
    expect(why('newest').length).toBeGreaterThan(1);
    const rank = new Map(a.pages.map((p) => [p.url, p.pagerank_share ?? -1]));
    const hubs = why('hub').map((u) => rank.get(u)!);
    expect(hubs).toEqual([...hubs].sort((x, y) => y - x));
    // The hubs are the highest-ranked pages left: every page picked after them ranks no higher.
    const afterHubs = s.stage2.filter((p) => p.picked_for !== 'hub').map((p) => rank.get(p.url)!);
    expect(Math.min(...hubs)).toBeGreaterThanOrEqual(Math.max(...afterHubs));
    expect(s.stage2.length).toBeGreaterThan(0);
  });
});

describe('nextCrawlBatch', () => {
  it("plans a stopped redirect's target, which the batch never requested", () => {
    const stopped = crawlRow({
      url: at('/a/moved-page'),
      outcome: 'fetched',
      status: 301,
      final_url: at('/b/target-page'),
    });
    const batch = crawlBatch(
      0,
      [crawlRow({ url: HOME, outcome: 'fetched', status: 200 }), stopped],
      [],
      [at('/b/target-page')],
    );
    expect(
      nextCrawlBatch([{ url: HOME, source: 'homepage', lastmod: null }], [batch], 500),
    ).toEqual([at('/b/target-page')]);
  });

  it('crawls no sitemap seed of another host, and coverage does not count one as discovered', () => {
    const seeds: Seed[] = [
      { url: HOME, source: 'homepage', lastmod: null },
      { url: 'https://www.p.test/x/elsewhere', source: 'sitemap', lastmod: null },
    ];
    const a = assembled(
      [crawlRow({ url: HOME, outcome: 'fetched', status: 200 })],
      [],
      HOME,
      seeds,
    );
    expect(a.coverage.pages_discovered).toBe(1);
    expect(
      nextCrawlBatch(
        seeds,
        [crawlBatch(0, [crawlRow({ url: HOME, outcome: 'fetched', status: 200 })])],
        500,
      ),
    ).toBeNull();
  });

  // The worker refuses a whole batch holding one URL off the site's default port (jwt_scope,
  // packages/worker/src/server.ts), so a crawled link such as a leftover dev link must not be planned.
  it('plans no discovered link on another port, nor the www twin’s, and coverage does not count one', () => {
    const ported = [
      'https://p.test:8443/admin',
      'http://www.p.test:8080/',
      'https://p.test:443/kept',
    ];
    const batch = crawlBatch(
      0,
      [crawlRow({ url: HOME, outcome: 'fetched', status: 200 })],
      [],
      [...ported, at('/ok')],
    );
    const seeds: Seed[] = [{ url: HOME, source: 'homepage', lastmod: null }];
    // https://p.test:443/kept is the default port written out: the URL parser drops it.
    expect(nextCrawlBatch(seeds, [batch], 500)).toEqual([at('/kept'), at('/ok')]);
    const a = assemble(
      {
        check: { id: CHECK, site_id: SITE, page_cap: 500 } as never,
        homepage_url: HOME,
        seeds,
        render: null,
      },
      readBatches([batch], { id: CHECK, site_id: SITE }, 'unreleased'),
    );
    expect(a.coverage.pages_discovered).toBe(3);
  });

  // The worker refuses a whole batch holding a URL over its request limit (invalid_body), and a
  // sitemap's <loc> can be any length.
  it('plans a URL at the worker’s URL limit, and none past it, from a sitemap or a link', () => {
    // HOME is 14 characters and the path's slash one more.
    const of = (length: number, tail: string) =>
      at(`/${tail}${'x'.repeat(length - HOME.length - 1 - tail.length)}`);
    const seedAt = of(MAX_URL_LENGTH, 's');
    const seedPast = of(MAX_URL_LENGTH + 1, 's');
    const linkAt = of(MAX_URL_LENGTH, 'l');
    const linkPast = of(MAX_URL_LENGTH + 1, 'l');
    for (const [u, n] of [
      [seedAt, MAX_URL_LENGTH],
      [seedPast, MAX_URL_LENGTH + 1],
      [linkAt, MAX_URL_LENGTH],
      [linkPast, MAX_URL_LENGTH + 1],
    ] as const)
      expect(canonicalizeUrl(u).length).toBe(n);
    const seeds: Seed[] = [
      { url: HOME, source: 'homepage', lastmod: null },
      { url: seedAt, source: 'sitemap', lastmod: null },
      { url: seedPast, source: 'sitemap', lastmod: null },
    ];
    const batch = crawlBatch(
      0,
      [crawlRow({ url: HOME, outcome: 'fetched', status: 200 })],
      [],
      [linkAt, linkPast],
    );
    expect(nextCrawlBatch(seeds, [batch], 500)).toEqual([seedAt, linkAt]);
    // Coverage counts the two within the limit, and the homepage; the two past it are not discovered.
    const a = assemble(
      {
        check: { id: CHECK, site_id: SITE, page_cap: 500 } as never,
        homepage_url: HOME,
        seeds,
        render: null,
      },
      readBatches([batch], { id: CHECK, site_id: SITE }, 'unreleased'),
    );
    expect(a.coverage.pages_discovered).toBe(3);
  });

  it('measures a URL as the crawl spells it: a path short as written but past the limit once encoded', () => {
    // Each 'é' is one character as written and six once percent-encoded (%C3%A9).
    const raw = at(`/${'é'.repeat(400)}`);
    expect(raw.length).toBeLessThanOrEqual(MAX_URL_LENGTH);
    expect(canonicalizeUrl(raw).length).toBeGreaterThan(MAX_URL_LENGTH);
    const seeds: Seed[] = [
      { url: HOME, source: 'homepage', lastmod: null },
      { url: raw, source: 'sitemap', lastmod: null },
    ];
    const batch = crawlBatch(
      0,
      [crawlRow({ url: HOME, outcome: 'fetched', status: 200 })],
      [],
      [raw],
    );
    expect(nextCrawlBatch(seeds, [batch], 500)).toBeNull();
  });

  // F-252: a server that answers /about/ and not /about gave a site of 404s when the crawl asked the
  // canonical spelling. The address asked is the one the site wrote; the identity stays canonical.
  it('asks a link in the spelling the site wrote, once whatever the spelling', () => {
    const batch = crawlBatch(
      0,
      [crawlRow({ url: HOME, outcome: 'fetched', status: 200 })],
      [],
      [at('/about/'), at('/about'), at('/About/'), at('/b/#part'), at('/c?y=2&x=1')],
    );
    const seeds: Seed[] = [{ url: HOME, source: 'homepage', lastmod: null }];
    expect(nextCrawlBatch(seeds, [batch], 500)).toEqual([
      at('/about/'),
      at('/About/'),
      at('/b/'),
      at('/c?y=2&x=1'),
    ]);
  });

  it('asks a sitemap seed as the sitemap spells it', () => {
    const seeds: Seed[] = [
      { url: HOME, source: 'homepage', lastmod: null },
      { url: at('/docs/'), source: 'sitemap', lastmod: null },
      { url: at('/docs'), source: 'sitemap', lastmod: null },
    ];
    expect(nextCrawlBatch(seeds, [], 500)).toEqual([HOME, at('/docs/')]);
  });

  it('asks no page again that a batch crawled, in whichever spelling', () => {
    const batch = crawlBatch(
      0,
      [
        crawlRow({ url: HOME, outcome: 'fetched', status: 200 }),
        crawlRow({ url: at('/x'), outcome: 'fetched', status: 200, final_url: at('/x/') }),
      ],
      [],
      [at('/x/'), at('/x'), at('/y/')],
    );
    const seeds: Seed[] = [{ url: HOME, source: 'homepage', lastmod: null }];
    expect(nextCrawlBatch(seeds, [batch], 500)).toEqual([at('/y/')]);
  });

  // F-252: the worker names a discovered URL as the site linked it (`/x/`); rows stay canonical.
  it('counts a page once in coverage, whichever spelling the site linked', () => {
    const batch = crawlBatch(
      0,
      [
        crawlRow({ url: HOME, outcome: 'fetched', status: 200 }),
        crawlRow({ url: at('/x'), outcome: 'fetched', status: 200, final_url: at('/x/') }),
      ],
      [],
      [at('/x/'), at('/y/'), at('/y')],
    );
    const a = assemble(
      {
        check: { id: CHECK, site_id: SITE, page_cap: 500 } as never,
        homepage_url: HOME,
        seeds: [{ url: HOME, source: 'homepage', lastmod: null }],
        render: null,
      },
      readBatches([batch], { id: CHECK, site_id: SITE }, 'unreleased'),
    );
    expect(a.coverage.pages_discovered).toBe(3);
    expect(a.unread).toEqual([at('/y')]);
  });

  it('crawls no sitemap seed on another port', () => {
    const seeds: Seed[] = [
      { url: HOME, source: 'homepage', lastmod: null },
      { url: 'https://p.test:8443/x/ported', source: 'sitemap', lastmod: null },
    ];
    expect(nextCrawlBatch(seeds, [], 500)).toEqual([HOME]);
  });
});

describe('askedAs (F-252)', () => {
  it('sends an address that is the same page, without a fragment, within the URL limit', () => {
    const part = fc.stringMatching(/^[a-zA-Z0-9-]{1,6}$/);
    const raw = fc
      .tuple(
        fc.constantFrom(
          'https://p.test',
          'https://P.test:443',
          'http://p.test:80',
          'https://p.test',
        ),
        fc.array(part, { maxLength: 3 }),
        fc.boolean(),
        fc.option(fc.array(fc.tuple(part, part), { minLength: 1, maxLength: 3 }), { nil: null }),
        fc.option(part, { nil: null }),
      )
      .map(
        ([origin, path, slash, q, frag]) =>
          `${origin}/${path.join('//')}${slash && path.length > 0 ? '/' : ''}${q ? `?${q.map(([k, v]) => `${k}=${v}`).join('&')}` : ''}${frag ? `#${frag}` : ''}`,
      );
    fc.assert(
      fc.property(raw, (r) => {
        const sent = askedAs(r);
        expect(canonicalizeUrl(sent)).toBe(canonicalizeUrl(r));
        expect(sent).not.toContain('#');
        expect(sent.length).toBeLessThanOrEqual(MAX_URL_LENGTH);
      }),
      { numRuns: 500 },
    );
  });
});

describe('answeredAt (F-252)', () => {
  it('asks a crawled page again where it answered, when that is the same page', () => {
    const row = (path: string, status: number, final: string | null) => ({
      ...crawlRow({ url: at(path), outcome: 'fetched', status }),
      final_url: final,
    });
    expect(answeredAt(row('/x', 200, at('/x/')))).toBe(at('/x/'));
    expect(answeredAt(row('/x', 200, at('/x')))).toBe(at('/x'));
    // Redirected to another page, or stopped on a redirect: the row's own address.
    expect(answeredAt(row('/w', 200, at('/v/')))).toBe(at('/w'));
    expect(answeredAt(row('/y', 301, at('/y/')))).toBe(at('/y'));
    expect(answeredAt(row('/z', 200, null))).toBe(at('/z'));
    expect(
      answeredAt(crawlRow({ url: HOME, outcome: 'fetched', status: 200, final_url: `${HOME}/` })),
    ).toBe(HOME);
  });
});

// Why a crawl ended, stored for the result's copy (B's question, inbox 082, 084): a crawl stopped at
// the plan's cap and one stopped by time read the same before. The coverage now says which, with the cap.
describe('coverage.stopped: why the crawl ended', () => {
  const seeds: Seed[] = [{ url: HOME, source: 'homepage', lastmod: null }];
  const stopped = (batch: ReturnType<typeof crawlBatch>, page_cap = 500) =>
    assemble(
      {
        check: { id: CHECK, site_id: SITE, page_cap } as never,
        homepage_url: HOME,
        seeds,
        render: null,
      },
      readBatches([batch], { id: CHECK, site_id: SITE }, 'unreleased'),
    ).coverage.stopped;
  const home = () => crawlRow({ url: HOME, outcome: 'fetched', status: 200 });
  const none = { at_cap: false, time_ran_out: false, site_stopped: false };

  it('nothing: the crawl read everything it found', () => {
    expect(stopped(crawlBatch(0, [home()]))).toEqual({ page_cap: 500, ...none });
  });

  it('at_cap: the crawl fetched its cap and more was found', () => {
    const rows = [home(), crawlRow({ url: at('/a'), outcome: 'fetched', status: 200 })];
    expect(stopped(crawlBatch(0, rows, [], [at('/b')]), 2)).toEqual({
      page_cap: 2,
      ...none,
      at_cap: true,
    });
  });

  it('time_ran_out: the planner still had URLs and no batch says why, or a batch’s time budget ran out', () => {
    expect(stopped(crawlBatch(0, [home()], [], [at('/b')]))).toEqual({
      page_cap: 500,
      ...none,
      time_ran_out: true,
    });
    const timed = crawlBatch(0, [home()], [], [at('/b')], { reasons: ['budget_seconds'] });
    expect(stopped(timed)?.time_ran_out).toBe(true);
  });

  it('site_stopped: a crawl batch says the site stopped it; another batch reason is not time', () => {
    const by = (reason: BatchPartialReason) =>
      stopped(crawlBatch(0, [home()], [], [at('/b')], { reasons: [reason] }));
    expect(by('site_stopped')).toEqual({ page_cap: 500, ...none, site_stopped: true });
  });

  it('a batch reason that does not end the crawl leaves time to end it (review of 7a73b839)', () => {
    for (const reason of ['result_size', 'budget_requests', 'budget_bytes'] as const) {
      const r = stopped(crawlBatch(0, [home()], [], [at('/b')], { reasons: [reason] }));
      expect(r, reason).toEqual({ page_cap: 500, ...none, time_ran_out: true });
    }
  });

  it('a site of exactly its cap’s pages is at the cap and finished; one page more makes it partial (S-511)', () => {
    const rows = [home(), crawlRow({ url: at('/a'), outcome: 'fetched', status: 200 })];
    const built = (more: string[]) =>
      assemble(
        {
          check: { id: CHECK, site_id: SITE, page_cap: 2 } as never,
          homepage_url: HOME,
          seeds,
          render: null,
        },
        readBatches([crawlBatch(0, rows, [], more)], { id: CHECK, site_id: SITE }, 'unreleased'),
      );
    // A link back to a page already read is not a page left.
    const whole = built([at('/a')]);
    expect(whole.coverage.stopped?.at_cap).toBe(true);
    expect(whole.status).toMatchObject({ status: 'finished', capped: false });
    const cut = built([at('/a'), at('/b')]);
    expect(cut.status).toMatchObject({ status: 'partial', capped: true, crawl_partial: false });
    expect(cut.coverage.jobs).toEqual({ crawl: true, crawler_tests: true });
  });

  /** Six 429s in a row in batch 1, which left `unasked` of its URLs not requested. */
  const refusedCrawl = (
    unasked: string[],
    reason: SiteStopReason | 'connection_resets' = 'six_consecutive_429_responses',
  ) => [
    crawlBatch(0, [home()], [], [at('/a'), at('/b'), ...unasked]),
    {
      ...crawlBatch(
        1,
        [
          ...['/a', '/b'].map((p) =>
            crawlRow({ url: at(p), outcome: 'fetched', status: 429, response: 'rate_limited' }),
          ),
          ...unasked.map((url) => crawlRow({ url, outcome: 'not_requested' })),
        ],
        [],
        [],
        unasked.length ? { reasons: ['budget_seconds', 'site_stopped'] } : null,
      ),
      findings: [siteStop(reason, unasked.length > 0)],
    },
  ];
  const builtOf = (batches: unknown[], page_cap: number) =>
    assemble(
      {
        check: { id: CHECK, site_id: SITE, page_cap } as never,
        homepage_url: HOME,
        seeds,
        render: null,
      },
      readBatches(batches, { id: CHECK, site_id: SITE }, 'unreleased'),
    );

  it('a crawl the six-429 stop ended: not at its cap, however many URLs were left unrequested, and no time (S-610)', () => {
    const unasked = Array.from({ length: 7 }, (_, i) => at(`/u${i}`));
    for (const reason of ['six_consecutive_429_responses', 'three_429_responses'] as const) {
      const { coverage, status } = builtOf(refusedCrawl(unasked, reason), 5);
      expect(coverage.pages_crawled, reason).toBe(3);
      expect(coverage.stopped, reason).toEqual({
        page_cap: 5,
        ...none,
        site_stopped: true,
        refused: true,
      });
      expect(status, reason).toMatchObject({ status: 'partial', capped: false, refused: true });
      expect(coverage.jobs?.crawl, reason).toBe(false);
    }
  });

  it('a stop on the crawl’s last request still ends it partial, with the pages it read (S-610)', () => {
    const { coverage, pages, status } = builtOf(refusedCrawl([]), 500);
    expect(status).toMatchObject({ status: 'partial', reasons: [], refused: true });
    expect(coverage.stopped).toMatchObject({ site_stopped: true, time_ran_out: false });
    expect(pages.map((p) => p.url)).toContain(HOME);
  });

  it('a stop for challenged pages is recorded as before (S-610)', () => {
    const [first, second] = refusedCrawl([at('/u')], 'four_consecutive_challenged_pages');
    const { coverage, status } = builtOf([first, second], 500);
    expect(coverage.stopped).toEqual({
      page_cap: 500,
      at_cap: false,
      time_ran_out: true,
      site_stopped: true,
    });
    expect(status.refused).toBe(false);
  });

  it('nextCrawlBatch plans nothing after the six-429 stop, and goes on after a stop for challenged pages (S-610)', () => {
    const left = (batches: ReturnType<typeof refusedCrawl>) =>
      nextCrawlBatch(
        seeds,
        batches.map((b) => ({ ...b, discovered_urls: [...b.discovered_urls, at('/later')] })),
        500,
      );
    expect(left(refusedCrawl([at('/u')]))).toBeNull();
    expect(left(refusedCrawl([at('/u')], 'three_429_responses'))).toBeNull();
    // A stop this build has no name for is not the six-429 one, so it ends nothing either.
    for (const other of ['four_consecutive_challenged_pages', 'connection_resets'] as const)
      expect(left(refusedCrawl([at('/u')], other)), other).toEqual([at('/later')]);
  });

  it('nextCrawlBatch reads only its own run’s stop: a continuation crawls on (S-610)', () => {
    const batches = refusedCrawl([at('/u')]);
    expect(nextCrawlBatch(seeds, batches, 500, 1)).toBeNull();
    expect(nextCrawlBatch(seeds, batches, 500, 2)).toEqual([at('/u')]);
  });

  it('a crawl that met its cap with a failed request is capped, and not at_cap (S-610)', () => {
    const rows = [home(), crawlRow({ url: at('/a'), outcome: 'failed' })];
    const { coverage, status } = builtOf([crawlBatch(0, rows, [], [at('/b')])], 2);
    expect(coverage.stopped).toEqual({ page_cap: 2, ...none });
    expect(status).toMatchObject({ status: 'partial', capped: true });
    expect(stoppedAtPageCap(coverage)).toBe(true);
  });

  it('at_cap counts the pages fetched across every batch', () => {
    const row = (p: string) => crawlRow({ url: at(p), outcome: 'fetched', status: 200 });
    const batches = [
      crawlBatch(0, [home(), row('/a')], [], [at('/c')]),
      crawlBatch(1, [row('/b')], [], [at('/c')]),
    ];
    const coverage = (cap: number) =>
      assemble(
        {
          check: { id: CHECK, site_id: SITE, page_cap: cap } as never,
          homepage_url: HOME,
          seeds,
          render: null,
        },
        readBatches(batches, { id: CHECK, site_id: SITE }, 'unreleased'),
      ).coverage.stopped;
    expect(coverage(3)?.at_cap).toBe(true);
    expect(coverage(4)?.at_cap).toBe(false);
  });
});

// R1: a continuation that crawled more keeps the pages an earlier run tested in its sample. They count
// toward the sample's bounds: the continuation picks new pages only up to what they leave.
describe('R1: kept pages count toward the sample’s bounds', () => {
  /** Pages `from`..`to - 1`, one template each for `templates` > 0, else all in template t0. */
  const pagesIn = (from: number, to: number, templates: number) =>
    Array.from({ length: to - from }, (_, k) => ok(`/t${(from + k) % templates}/page-${from + k}`));
  /**
   * An earlier run crawled the homepage and 60 pages in 3 templates (0) and tested `kept` of them (1);
   * the continuation crawled 40 pages in 40 templates of their own (2).
   */
  function continued(kept: number) {
    const first = [crawlRow({ url: HOME, outcome: 'fetched', status: 200 }), ...pagesIn(0, 60, 3)];
    const more = Array.from({ length: 40 }, (_, k) => ok(`/n${k}/page-${k}`));
    let id = 0;
    const tested = [HOME, ...first.slice(1, kept).map((r) => r.url)];
    const tests = tested.flatMap((u) => [
      accessRow(++id, u, null, 'allowed', 'control'),
      accessRow(++id, u, 'OAI-SearchBot', u.endsWith('page-1') ? 'rate_limited' : 'allowed'),
    ]);
    const batches = [
      crawlBatch(
        0,
        first,
        first.slice(1).map((r) => edge(HOME, r.url)),
      ),
      accessBatch(1, tests),
      crawlBatch(
        2,
        more,
        more.map((r) => edge(HOME, r.url)),
      ),
    ];
    const s = sample(
      assemble(
        {
          check: { id: CHECK, site_id: SITE, page_cap: 500 } as never,
          homepage_url: HOME,
          seeds: [],
          render: null,
        },
        readBatches(batches, { id: CHECK, site_id: SITE }, 'unreleased'),
      ),
    );
    return { s, kept: new Set(tested) };
  }

  it('takes no new page when the kept pages fill the whole sample', () => {
    const { s, kept } = continued(STAGE2_MAX_PAGES);
    expect(kept.size).toBe(STAGE2_MAX_PAGES);
    const all = [...s.stage1, ...s.stage2].map((p) => p.url);
    expect(new Set(all)).toEqual(kept);
  });

  it(`picks new stage-1 pages only up to what the kept pages leave of ${STAGE1_MAX_PAGES}`, () => {
    const { s, kept } = continued(10);
    expect(kept.size).toBe(10);
    const stage1 = s.stage1.map((p) => p.url);
    for (const u of kept) expect(stage1).toContain(u);
    expect(stage1).toHaveLength(STAGE1_MAX_PAGES);
    // The kept page that differs calls for stage 2, which fills the rest to the whole bound.
    expect(s.stage2_needed).toBe(true);
    expect([...s.stage1, ...s.stage2]).toHaveLength(STAGE2_MAX_PAGES);
  });
});

// Inbox 083: on a site whose sitemap is larger than the cap, the crawl read the home page and the
// first sitemap entries and no linked page, then scored orphans and depth over that set as if it were
// the whole graph (measured on staging: ma.tt, 499 of 500 pages read with no depth). With a sitemap
// larger than the cap the crawl reads links outward from the home page first, and sitemap entries
// only once no link is left to ask; a sitemap that fits the cap keeps today's order.
describe('links before the sitemap when the sitemap is larger than the cap', () => {
  const sitemap = (n: number): Seed[] =>
    Array.from({ length: n }, (_, i) => ({
      url: at(`/s/${i}/`),
      source: 'sitemap',
      lastmod: null,
    }));
  const homeSeed: Seed = { url: HOME, source: 'homepage', lastmod: null };
  const read = (urls: string[], discovered: string[] = [], n = 0) =>
    crawlBatch(
      n,
      urls.map((u) => crawlRow({ url: canonicalizeUrl(u), outcome: 'fetched', status: 200 })),
      [],
      discovered,
    );

  it('reads the home page alone first, then the links it found, not the sitemap', () => {
    const seeds = [homeSeed, ...sitemap(10)];
    expect(nextCrawlBatch(seeds, [], 5)).toEqual([HOME]);
    const links = [at('/a/'), at('/b/'), at('/c/')];
    expect(nextCrawlBatch(seeds, [read([HOME], links)], 5)).toEqual(links);
  });

  it('asks sitemap entries only once no link is left, up to the cap', () => {
    const seeds = [homeSeed, ...sitemap(10)];
    const batches = [read([HOME], [at('/a/')], 0), read([at('/a/')], [], 1)];
    expect(nextCrawlBatch(seeds, batches, 5)).toEqual([at('/s/0/'), at('/s/1/'), at('/s/2/')]);
  });

  it('keeps today’s order when the sitemap fits the cap: the home page and the sitemap first', () => {
    const seeds = [homeSeed, ...sitemap(4)];
    expect(nextCrawlBatch(seeds, [], 5)).toEqual([HOME, ...sitemap(4).map((s) => s.url)]);
  });

  it('reads a connected set: every page read after the home page was linked from a page read before it', () => {
    // A site of 60 pages, each linking the next two, and a sitemap of 300 listing other pages first.
    const seeds = [homeSeed, ...sitemap(300)];
    const linksOf = (u: string) => {
      const m = /\/p\/(\d+)\/$/.exec(u);
      const i = u === HOME ? 0 : m ? Number(m[1]) + 1 : 1000;
      return i < 60 ? [at(`/p/${i}/`), at(`/p/${i + 1}/`)] : [];
    };
    const batches: ReturnType<typeof crawlBatch>[] = [];
    const linked = new Set<string>([canonicalizeUrl(HOME)]);
    for (let n = 0; n < 100; n++) {
      const next = nextCrawlBatch(seeds, batches, 40);
      if (next === null) break;
      for (const u of next) expect(linked.has(canonicalizeUrl(u))).toBe(true);
      const found = next.flatMap(linksOf);
      for (const u of found) linked.add(canonicalizeUrl(u));
      batches.push(read(next, found, n));
    }
    expect(batches.reduce((k, b) => k + b.pages.length, 0)).toBe(40);
  });
});
