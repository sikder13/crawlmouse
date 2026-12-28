import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BatchPartialReasonSchema, type BatchPartialReason } from '@crawlmouse/types/v2';
import { accessBatch, crawlBatch, siteStop } from '../../../fixtures/v2/build/rows.js';
import { decideStatus, PARTIAL_RULE } from './status.js';

const partial = (reasons: BatchPartialReason[]) => ({ reasons });
const crawlWith = (reasons: BatchPartialReason[]) => ({
  crawl: [crawlBatch(0, [], [], [], reasons.length ? partial(reasons) : null)],
  access: [],
});

describe("a built check's status", () => {
  it('decides every partial reason the contract lists', () => {
    expect(Object.keys(PARTIAL_RULE).sort()).toEqual([...BatchPartialReasonSchema.options].sort());
  });

  it('is finished when no batch did less than it was asked', () => {
    expect(decideStatus(crawlWith([]))).toEqual({
      status: 'finished',
      reasons: [],
      crawl_partial: false,
      unfinished: [],
      capped: false,
      refused: false,
      jobs: { crawl: true, crawler_tests: true },
    });
  });

  it.each(BatchPartialReasonSchema.options.filter((r) => PARTIAL_RULE[r].partial))(
    'is partial, the crawl cut short, for %s on a crawl batch',
    (reason) => {
      expect(decideStatus(crawlWith([reason]))).toEqual({
        status: 'partial',
        reasons: [reason],
        crawl_partial: true,
        unfinished: [],
        capped: false,
        refused: false,
        jobs: { crawl: false, crawler_tests: true },
      });
    },
  );

  it('is finished for a Crawl-delay honoured in full: slow, and every URL still fetched', () => {
    expect(decideStatus(crawlWith(['crawl_delay_10s_or_more']))).toEqual({
      status: 'finished',
      reasons: [],
      crawl_partial: false,
      unfinished: [],
      capped: false,
      refused: false,
      jobs: { crawl: true, crawler_tests: true },
    });
  });

  it("is partial for an access batch's spent budget, without telling the structure detectors the crawl was cut", () => {
    const b = { ...accessBatch(1, []), partial: partial(['budget_requests']) };
    expect(decideStatus({ crawl: [crawlBatch(0, [])], access: [b] })).toEqual({
      status: 'partial',
      reasons: ['budget_requests'],
      crawl_partial: false,
      unfinished: [],
      capped: false,
      refused: false,
      jobs: { crawl: true, crawler_tests: false },
    });
  });

  it('lists each reason once, sorted, across batches', () => {
    const batches = {
      crawl: [
        crawlBatch(0, [], [], [], partial(['site_stopped', 'budget_bytes'])),
        crawlBatch(1, [], [], [], partial(['budget_bytes'])),
      ],
      access: [],
    };
    expect(decideStatus(batches).reasons).toEqual(['budget_bytes', 'site_stopped']);
  });

  it('is partial, the crawl cut short, when the crawl was not run to its end', () => {
    expect(decideStatus(crawlWith([]), ['crawl'])).toEqual({
      status: 'partial',
      reasons: [],
      crawl_partial: true,
      unfinished: ['crawl'],
      capped: false,
      refused: false,
      jobs: { crawl: false, crawler_tests: true },
    });
  });

  it('is partial, the crawl whole, when the sample was not tested to its end', () => {
    expect(decideStatus(crawlWith([]), ['sample'])).toEqual({
      status: 'partial',
      reasons: [],
      crawl_partial: false,
      unfinished: ['sample'],
      capped: false,
      refused: false,
      jobs: { crawl: true, crawler_tests: false },
    });
  });

  it('is partial, with both jobs done, when the crawl stopped at its page cap with URLs left (S-511)', () => {
    expect(decideStatus(crawlWith([]), [], true)).toEqual({
      status: 'partial',
      reasons: [],
      crawl_partial: false,
      unfinished: [],
      capped: true,
      refused: false,
      jobs: { crawl: true, crawler_tests: true },
    });
  });

  it('is partial and refused when the last crawl batch recorded the six-429 stop, under either name (S-610)', () => {
    for (const reason of ['six_consecutive_429_responses', 'three_429_responses'] as const) {
      const stopped = { ...crawlBatch(1, []), findings: [siteStop(reason)] };
      const d = decideStatus({ crawl: [crawlBatch(0, []), stopped], access: [] });
      expect(d, reason).toMatchObject({
        status: 'partial',
        refused: true,
        crawl_partial: true,
        jobs: { crawl: false },
      });
      // A later crawl batch without it went on: the stop did not end the crawl.
      const went = decideStatus({ crawl: [stopped, crawlBatch(2, [])], access: [] });
      expect(went, reason).toMatchObject({ status: 'finished', refused: false });
    }
  });

  it('is refused for that stop in the last access batch, and never for a stop on challenged pages (S-610)', () => {
    const access = (reason: Parameters<typeof siteStop>[0]) =>
      decideStatus({
        crawl: [crawlBatch(0, [])],
        access: [{ ...accessBatch(1, []), findings: [siteStop(reason)] }],
      });
    expect(access('six_consecutive_429_responses')).toMatchObject({
      refused: true,
      jobs: { crawl: true },
    });
    expect(access('four_consecutive_challenged_pages').refused).toBe(false);
    const challenged = {
      ...crawlBatch(0, [], [], [], partial(['site_stopped'])),
      findings: [siteStop('four_consecutive_challenged_pages')],
    };
    expect(decideStatus({ crawl: [challenged], access: [] })).toMatchObject({
      status: 'partial',
      reasons: ['site_stopped'],
      refused: false,
    });
  });

  it('is partial exactly when a job did not finish or the crawl was capped, for any reasons on any batch and any unfinished list (owner rule R3)', () => {
    const reason = fc.constantFrom(...BatchPartialReasonSchema.options);
    fc.assert(
      fc.property(
        fc.array(reason, { maxLength: 3 }),
        fc.array(reason, { maxLength: 3 }),
        fc.subarray(['crawl', 'sample'] as const),
        fc.boolean(),
        (onCrawl, onAccess, unfinished, capped) => {
          const d = decideStatus(
            {
              crawl: [crawlBatch(0, [], [], [], onCrawl.length ? partial(onCrawl) : null)],
              access: [
                { ...accessBatch(1, []), partial: onAccess.length ? partial(onAccess) : null },
              ],
            },
            [...unfinished],
            capped,
          );
          expect(d.status === 'finished').toBe(d.jobs.crawl && d.jobs.crawler_tests && !capped);
          expect(d.jobs.crawl).toBe(!d.crawl_partial);
          const counted = (rs: string[]) =>
            rs.some((r) => PARTIAL_RULE[r as BatchPartialReason].partial);
          expect(d.jobs.crawler_tests).toBe(!unfinished.includes('sample') && !counted(onAccess));
        },
      ),
    );
  });
});
