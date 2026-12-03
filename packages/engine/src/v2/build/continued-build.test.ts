/**
 * R1: the build of a check a continuation took further than its first run. The batches are the
 * recorded built-site fixture's (fixtures/v2/build), renumbered as runs number them: a continuation's
 * batches come after every batch of the runs before it (inngest/check.ts, `continuation.firstBatch`).
 */
import { describe, expect, it } from 'vitest';
import type {
  AccessBatchResult,
  AccessTest,
  BatchResult,
  CrawlBatchResult,
} from '@crawlmouse/types/v2';
import { CHECK, readRecorded, recordedInput } from '../../../fixtures/v2/build/recorded.js';
import {
  CHECK as RCHECK,
  SITE as RSITE,
  crawlBatch,
  crawlRow,
} from '../../../fixtures/v2/build/rows.js';
import { assemble } from './assemble.js';
import { readBatches } from './batches.js';
import { buildCheckWithStatus } from './build.js';
import { decideContinue } from './continue.js';
import { nextCrawlBatch, sample } from './plan.js';
import { decideStatus } from './status.js';
import type { BuildInput, Seed } from './types.js';

const recorded = readRecorded('batches');
const [crawl0, crawl1] = recorded.filter((b): b is CrawlBatchResult => b.kind === 'crawl');
const access = recorded.filter((b): b is AccessBatchResult => b.kind === 'access');

const numbered = <B extends BatchResult>(b: B, n: number): B => ({
  ...structuredClone(b),
  batch_id: `${CHECK}:${n}`,
});

const assembledOf = (batches: readonly BatchResult[]) =>
  assemble(
    { ...recordedInput(), render: null },
    readBatches(batches, recordedInput().check, 'unreleased'),
  );

/**
 * Crawler tests of `pages` in batch `n`: each page tested as the recording tested a page of its
 * template (the homepage's rows otherwise), so every row is one the worker wrote, moved to the page.
 */
function testsOf(
  pages: readonly { url: string; template_key: string }[],
  n: number,
): AccessBatchResult {
  const rows = access.flatMap((b) => b.access_tests);
  const homepage = rows.filter((t) => t.template_key === '/' && t.page_url === rows[0]!.page_url);
  let id = 0;
  const tests: AccessTest[] = pages.flatMap((p) => {
    const like = rows.filter((t) => t.template_key === p.template_key);
    return (like.length > 0 ? like.filter((t) => t.page_url === like[0]!.page_url) : homepage).map(
      (t) => ({
        ...t,
        id: `e1000000-0000-4000-8000-${String(n).padStart(4, '0')}${String(++id).padStart(8, '0')}`,
        page_url: p.url,
        template_key: p.template_key,
        final_url: t.final_url === null ? null : p.url,
      }),
    );
  });
  return { ...numbered(access[0]!, n), access_tests: tests };
}

/**
 * A first run that crawled only the recorded first batch (0) and ran its crawler tests: stage 1 (1),
 * then stage 2 (2), which the recording's refused blog calls for, each planned as the run plans it.
 */
function firstRun(): BatchResult[] {
  const crawl = numbered(crawl0!, 0);
  const stage1 = testsOf(sample(assembledOf([crawl])).stage1, 1);
  const s = sample(assembledOf([crawl, stage1]));
  expect(s.stage2_needed).toBe(true);
  return [crawl, stage1, testsOf(s.stage2, 2)];
}

/** The first run, and the continuation's crawl: the recorded second batch, as batch 3. */
const continued = (): BuildInput => ({
  ...recordedInput(),
  batches: [...firstRun(), numbered(crawl1!, 3)],
  render: null,
});
const firstRunTested = () =>
  new Set(
    firstRun()
      .flatMap((b) => (b.kind === 'access' ? b.access_tests : []))
      .map((t) => t.page_url),
  );

describe('R1: a continuation that crawls more after the first run tested crawler access', () => {
  // Independent truth: the pages the recording tested are what one run of the whole crawl samples.
  const oneRun = new Set(access.flatMap((b) => b.access_tests.map((t) => t.page_url)));
  const P = 'https://built-site.test/products';
  const FELL_OUT = [
    `${P}/camping-tents-item-1`,
    `${P}/camping-tents-item-2`,
    `${P}/camping-tents-item-3`,
    `${P}/camping-tents-item-4`,
    `${P}/camping-tents-item-5`,
    `${P}/forgotten-lantern`,
  ];

  it('is the recorded case: pages the first run tested are not in what one run of the whole crawl samples', () => {
    // Step 5's measurement: one of the six stage-1 pages after the first crawl batch is not in the
    // whole crawl's stage 1. Stage 2's picks hold it again; six of the first run's stage-2 pages
    // they do not.
    const stage1 = sample(assembledOf([crawl0!])).stage1.map((p) => p.url);
    expect(stage1).toHaveLength(6);
    expect(stage1.filter((u) => !oneRun.has(u))).toEqual([]);
    expect(firstRunTested().size).toBe(50);
    expect([...firstRunTested()].filter((u) => !oneRun.has(u)).sort()).toEqual(FELL_OUT);
  });

  it('builds: every page the first run tested stays in the sample, and its tests are kept', () => {
    const input = continued();
    const { built } = buildCheckWithStatus(input);
    const sampled = new Set(built.page_results.filter((p) => p.sampled).map((p) => p.url));
    for (const url of firstRunTested()) expect(sampled).toContain(url);
    const tests = input.batches.flatMap((b) =>
      (b as BatchResult).kind === 'access' ? (b as AccessBatchResult).access_tests : [],
    );
    expect(built.access_tests.map((t) => t.id).sort()).toEqual(tests.map((t) => t.id).sort());
  });

  it('plans no tested page again: what the continuation’s crawler tests ask is untested pages only', () => {
    const tested = firstRunTested();
    const s = sample(assembledOf(continued().batches as BatchResult[]));
    const all = [...s.stage1, ...s.stage2].map((p) => p.url);
    for (const url of tested) expect(all).toContain(url);
    // The whole crawl's stage 1 as one run plans it, less what the first run tested.
    const whole = sample(assembledOf([numbered(crawl0!, 0), numbered(crawl1!, 1)]));
    expect(s.stage1.map((p) => p.url).filter((u) => !tested.has(u))).toEqual(
      whole.stage1.map((p) => p.url).filter((u) => !tested.has(u)),
    );
  });

  it('still refuses a test of a page the sample does not hold, in a batch after the last crawl', () => {
    const input = continued();
    const unsampled = buildCheckWithStatus(input).built.page_results.find(
      (p) => !p.sampled && p.status_code === 200 && p.is_html,
    )!;
    const late = testsOf([unsampled], 4);
    expect(() => buildCheckWithStatus({ ...input, batches: [...input.batches, late] })).toThrow(
      /an access test of .*, which the sample does not hold/,
    );
  });
});

// ── R1: URLs a cut batch did not request, asked again by a later run ──────────────────────────────

const G = 'https://g.test';
const seedsG: Seed[] = [
  { url: `${G}/`, source: 'homepage', lastmod: null },
  ...['/a', '/b', '/c', '/d'].map((p) => ({
    url: `${G}${p}`,
    source: 'sitemap' as const,
    lastmod: null,
  })),
];
const fetchedG = (path: string) =>
  crawlRow({ url: `${G}${path}`, outcome: 'fetched', status: 200 });
const unaskedG = (path: string) => crawlRow({ url: `${G}${path}`, outcome: 'not_requested' });
const CUT: CrawlBatchResult['partial'] = { reasons: ['budget_seconds'] };

describe('R1: nextCrawlBatch asks again what an earlier run did not request', () => {
  // The first run's batch 0 fetched the homepage and /a, and ran out of time before /b and /c.
  const first = [
    crawlBatch(0, [fetchedG(''), fetchedG('/a'), unaskedG('/b'), unaskedG('/c')], [], [], CUT),
  ];

  it('asks a continuation (its batches from 1) for the URLs the earlier run left unrequested', () => {
    expect(nextCrawlBatch(seedsG, first, 500, 1)).toEqual([`${G}/b`, `${G}/c`, `${G}/d`]);
  });

  it('asks the run that left them for none of them again: a first run plans as before', () => {
    expect(nextCrawlBatch(seedsG, first, 500)).toEqual([`${G}/d`]);
    // The continuation's own unrequested rows are not asked again in that run either.
    const own = [
      ...first,
      crawlBatch(1, [unaskedG('/b'), unaskedG('/c'), unaskedG('/d')], [], [], CUT),
    ];
    expect(nextCrawlBatch(seedsG, own, 500, 1)).toBeNull();
    // A later continuation asks them again.
    expect(nextCrawlBatch(seedsG, own, 500, 2)).toEqual([`${G}/b`, `${G}/c`, `${G}/d`]);
  });

  it('counts against the cap only what was requested: a row with no request in it spends none', () => {
    // Two requested (the homepage and /a): a cap of 4 leaves room for two of the three.
    expect(nextCrawlBatch(seedsG, first, 4, 1)).toEqual([`${G}/b`, `${G}/c`]);
    expect(nextCrawlBatch(seedsG, first, 2, 1)).toBeNull();
    // Before: the unrequested rows spent the cap, and a cap of 4 left nothing.
    expect(nextCrawlBatch(seedsG, first, 4)).toBeNull();
  });

  it('never asks again a URL an earlier run requested, whatever its row says', () => {
    const failed = crawlRow({ url: `${G}/b`, outcome: 'failed' });
    const disallowed = crawlRow({ url: `${G}/c`, outcome: 'robots_disallowed' });
    const earlier = [
      crawlBatch(0, [fetchedG(''), fetchedG('/a'), failed, disallowed], [], [], CUT),
    ];
    expect(nextCrawlBatch(seedsG, earlier, 500, 1)).toEqual([`${G}/d`]);
  });
});

describe('R1: readBatches takes a URL asked again by a later batch', () => {
  const read = (batches: unknown[]) =>
    readBatches(batches, { id: RCHECK, site_id: RSITE }, 'unreleased');
  const urls = (b: CrawlBatchResult) => b.pages.map((p) => p.url);

  it('keeps the later row of a URL an earlier batch did not request, and drops the earlier one', () => {
    const b = read([
      crawlBatch(0, [fetchedG(''), unaskedG('/b')], [], [], CUT),
      crawlBatch(1, [fetchedG('/b')]),
    ]);
    expect(b.crawl.map(urls)).toEqual([[`${G}`], [`${G}/b`]]);
    expect(b.crawl[1]!.pages[0]!.outcome).toBe('fetched');
  });

  it('still refuses a URL requested in two batches', () => {
    expect(() =>
      read([crawlBatch(0, [fetchedG(''), fetchedG('/b')]), crawlBatch(1, [unaskedG('/b')])]),
    ).toThrow(/crawled in two batches/);
    expect(() =>
      read([
        crawlBatch(0, [crawlRow({ url: `${G}/b`, outcome: 'failed' })]),
        crawlBatch(1, [fetchedG('/b')]),
      ]),
    ).toThrow(/crawled in two batches/);
  });
});

describe('R1: a partial reason a later run resolved is cleared; one it did not stays', () => {
  const read = (batches: unknown[]) =>
    readBatches(batches, { id: RCHECK, site_id: RSITE }, 'unreleased');

  it('clears the earlier batch’s reason when a later batch asked again every URL it left', () => {
    const b = read([
      crawlBatch(0, [fetchedG(''), unaskedG('/b'), unaskedG('/c')], [], [], CUT),
      crawlBatch(1, [fetchedG('/b'), fetchedG('/c')]),
    ]);
    expect(b.crawl[0]!.partial).toBeNull();
    expect(decideStatus(b).status).toBe('finished');
  });

  it('keeps it when a URL the batch left was not asked again', () => {
    const b = read([
      crawlBatch(0, [fetchedG(''), unaskedG('/b'), unaskedG('/c')], [], [], CUT),
      crawlBatch(1, [fetchedG('/b')]),
    ]);
    expect(b.crawl[0]!.partial).toEqual(CUT);
    expect(decideStatus(b)).toMatchObject({ status: 'partial', reasons: ['budget_seconds'] });
  });

  it('keeps the reason of the later batch that was itself cut short', () => {
    const b = read([
      crawlBatch(0, [fetchedG(''), unaskedG('/b'), unaskedG('/c')], [], [], CUT),
      crawlBatch(1, [fetchedG('/b'), unaskedG('/c')], [], [], CUT),
    ]);
    expect(b.crawl[0]!.partial).toBeNull();
    expect(b.crawl[1]!.partial).toEqual(CUT);
    expect(decideStatus(b)).toMatchObject({ status: 'partial', reasons: ['budget_seconds'] });
  });

  it('keeps a reason asking again cannot resolve: a result past its size', () => {
    const b = read([
      crawlBatch(0, [fetchedG(''), unaskedG('/b')], [], [], {
        reasons: ['budget_seconds', 'result_size'],
      }),
      crawlBatch(1, [fetchedG('/b')]),
    ]);
    expect(b.crawl[0]!.partial).toEqual({ reasons: ['result_size'] });
  });

  it('keeps it when the batch stopped a redirect: the Location it named was not asked', () => {
    const stopped = crawlRow({
      url: `${G}/r`,
      outcome: 'fetched',
      status: 301,
      final_url: `${G}/elsewhere`,
    });
    const b = read([
      crawlBatch(0, [fetchedG(''), stopped, unaskedG('/b')], [], [], CUT),
      crawlBatch(1, [fetchedG('/b')]),
    ]);
    expect(b.crawl[0]!.partial).toEqual(CUT);
  });

  it('touches no batch of a check that asked nothing again: a first run reads as before', () => {
    const batches = [crawlBatch(0, [fetchedG(''), unaskedG('/b')], [], [], CUT)];
    expect(read(batches).crawl).toEqual(batches);
  });
});

describe('R1 on the recorded site: a continuation asks again what the first run’s cut batch did not request', () => {
  const RECORDED_CUT: CrawlBatchResult['partial'] = { reasons: ['budget_seconds'] };
  /** The first run: crawl batch 0, then batch 1 cut before any of the recorded second batch's URLs. */
  const firstRun = (): BatchResult[] => [
    numbered(crawl0!, 0),
    {
      ...numbered(crawl1!, 1),
      pages: crawl1!.pages.map((p) => ({
        ...crawlRow({ url: p.url, outcome: 'not_requested' }),
        check_id: CHECK,
      })),
      link_edges: [],
      discovered_urls: [],
      partial: RECORDED_CUT,
    },
  ];
  const oneRun = buildCheckWithStatus({ ...recordedInput(), batches: recorded, render: null });

  it('builds what one run builds: the URLs asked again are read from the continuation’s batch', () => {
    // The continuation: the recorded second batch (2) and the recorded crawler tests (3, 4).
    const input: BuildInput = {
      ...recordedInput(),
      batches: [
        ...firstRun(),
        numbered(crawl1!, 2),
        numbered(access[0]!, 3),
        numbered(access[1]!, 4),
      ],
      render: null,
    };
    const { built } = buildCheckWithStatus(input);
    // Independent truth: one uncut run of the same crawl, page for page and link for link.
    const urls = (b: typeof built) => b.page_results.map((p) => [p.url, p.status_code]);
    expect(urls(built)).toEqual(urls(oneRun.built));
    expect(built.link_edges).toEqual(oneRun.built.link_edges);
  });

  it('ends finished when the continuation fetched them and tested the sample: what one run builds', () => {
    // The continuation: the recorded second batch (2) and the recorded crawler tests (3, 4).
    const input: BuildInput = {
      ...recordedInput(),
      batches: [
        ...firstRun(),
        numbered(crawl1!, 2),
        numbered(access[0]!, 3),
        numbered(access[1]!, 4),
      ],
      render: null,
    };
    const { built, status } = buildCheckWithStatus(input);
    expect(status).toMatchObject({ status: 'finished', reasons: [], unfinished: [] });
    expect(built.check.status).toBe('finished');
    expect(decideContinue(status, 1, null)).toEqual({ action: 'persist', why: 'finished' });
    // Independent truth: one uncut run of the same crawl.
    expect(oneRun.status.status).toBe('finished');
    expect(built.page_results).toEqual(oneRun.built.page_results);
    expect(built.link_edges).toEqual(oneRun.built.link_edges);
  });

  it('stays partial for the reason when the continuation was cut short again', () => {
    const recut = numbered(crawl1!, 2);
    const last = recut.pages.length - 1;
    recut.pages[last] = {
      ...crawlRow({ url: recut.pages[last]!.url, outcome: 'not_requested' }),
      check_id: CHECK,
    };
    recut.partial = RECORDED_CUT;
    const { status } = buildCheckWithStatus({
      ...recordedInput(),
      batches: [...firstRun(), recut],
      render: null,
    });
    expect(status).toMatchObject({ status: 'partial', reasons: ['budget_seconds'] });
    expect(decideContinue(status, 1, null)).toMatchObject({ action: 'defer' });
  });
});
