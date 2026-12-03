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
import { assemble } from './assemble.js';
import { readBatches } from './batches.js';
import { buildCheckWithStatus } from './build.js';
import { sample } from './plan.js';
import type { BuildInput } from './types.js';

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
