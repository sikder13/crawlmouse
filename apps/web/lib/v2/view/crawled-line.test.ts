import type { FixtureDataset } from '@crawlmouse/types/v2';
import { describe, expect, it } from 'vitest';
import { fixture } from '../fixtures';
import { auditDoc } from '../reports/generate-doc';
import { seoShortSummary, seoSummary } from '../sentences';
import { GONE_STATUSES } from '../../../../../packages/engine/src/v2/detectors/thresholds';
import { NOT_FOUND_STATUSES, partialNotice, resultView } from './result';
import { structureView } from './segment/structure';

/**
 * The coverage line counts pages, not addresses (QA F-244): a site of 21 pages that links to two
 * missing ones was "All 23 pages crawled". Built from the real fixtures, with chosen rows answering
 * 404, 410 or 500, so `coverage` is the fixture's own and only the statuses vary.
 */
const CLEAN = fixture('clean-site');
const CLEAN_CHECK = 'c0000000-0000-4000-8000-000000000065';
const CHALLENGED = fixture('challenged-site');
const CHALLENGED_RECHECK = 'c0000000-0000-4000-8000-0000000000ca';

/** `d` with the first `statuses.length` of `checkId`'s served pages answering those statuses. */
function answering(d: FixtureDataset, checkId: string, statuses: number[]): FixtureDataset {
  let next = 0;
  const page_results = d.page_results.map((p) =>
    p.check_id === checkId && p.status_code === 200 && next < statuses.length
      ? { ...p, status_code: statuses[next++]! }
      : p,
  );
  // A fixture keeps a sample of a check's rows; refuse rather than change fewer than asked.
  if (next !== statuses.length) throw new Error(`only ${next} served rows to change`);
  return { ...d, page_results };
}
const lineOf = (d: FixtureDataset, checkId: string) =>
  resultView(d, checkId, { map: null }).crawledLine;

describe('the coverage line', () => {
  it('reads as before when every address answered with a page', () => {
    expect(lineOf(CLEAN, CLEAN_CHECK)).toBe('All 38 pages crawled');
    expect(lineOf(CHALLENGED, CHALLENGED_RECHECK)).toBe('96 of 140 pages crawled');
  });

  it('takes addresses that answered 404 or 410 off both counts, and names them', () => {
    expect(lineOf(answering(CLEAN, CLEAN_CHECK, [404, 404]), CLEAN_CHECK)).toBe(
      'All 36 pages crawled; 2 addresses answered not found or gone',
    );
    expect(lineOf(answering(CLEAN, CLEAN_CHECK, [410]), CLEAN_CHECK)).toBe(
      'All 37 pages crawled; 1 address answered not found or gone',
    );
  });

  it('does the same on a crawl that stopped short', () => {
    expect(lineOf(answering(CHALLENGED, CHALLENGED_RECHECK, [404]), CHALLENGED_RECHECK)).toBe(
      '95 of 139 pages crawled; 1 address answered not found or gone',
    );
  });

  it('still counts a page that answered with an error other than not found', () => {
    expect(lineOf(answering(CLEAN, CLEAN_CHECK, [500, 503]), CLEAN_CHECK)).toBe(
      'All 38 pages crawled',
    );
  });

  it('is the line the PDF prints', () => {
    const d = answering(CLEAN, CLEAN_CHECK, [404, 404]);
    expect(
      auditDoc({ dataset: d, checkId: CLEAN_CHECK }, { home: 'https://crawlmouse.com/' }).lines,
    ).toContain('All 36 pages crawled; 2 addresses answered not found or gone');
  });
});

describe('the partial-crawl line', () => {
  /** The clean check stopped 44 pages short, with `statuses` answered by its first served pages. */
  const partialWith = (statuses: number[], uncrawled = 44) => {
    const d = answering(structuredClone(CLEAN), CLEAN_CHECK, statuses);
    const c = d.checks.find((x) => x.id === CLEAN_CHECK)!;
    c.status = 'partial';
    c.coverage = { ...c.coverage!, pages_discovered: c.coverage!.pages_crawled + uncrawled };
    return d;
  };
  const noticeOf = (d: FixtureDataset) => partialNotice(d, CLEAN_CHECK);

  it('reads as before when every address answered with a page', () => {
    expect(noticeOf(partialWith([]))).toBe(
      'This audit is partial: 44 of the 82 pages found were not crawled.',
    );
  });

  it('counts the pages the crawled line counts, and says where the other addresses are', () => {
    const d = partialWith([404, 410]);
    expect(lineOf(d, CLEAN_CHECK)).toBe(
      '36 of 80 pages crawled; 2 addresses answered not found or gone',
    );
    expect(noticeOf(d)).toBe(
      'This audit is partial: 44 of the 80 pages found were not crawled, and 2 addresses that answered not found or gone are not in this total.',
    );
  });

  it('words one address in the singular', () => {
    expect(noticeOf(partialWith([404]))).toBe(
      'This audit is partial: 44 of the 81 pages found were not crawled, and 1 address that answered not found or gone is not in this total.',
    );
  });

  it('gives no page total when every page found was crawled', () => {
    expect(noticeOf(partialWith([404], 0))).not.toMatch(/not crawled|not in this total/);
  });
});

describe('the statuses that are not pages', () => {
  it('are the engine’s own gone statuses', () => {
    expect([...NOT_FOUND_STATUSES]).toEqual([...GONE_STATUSES]);
  });
});

describe('a partial crawl claims nothing of the pages it did not crawl (inbox 059)', () => {
  const clean = CLEAN.checks.find((c) => c.id === CLEAN_CHECK)!;
  const partial = {
    ...clean,
    coverage: { ...clean.coverage!, pages_discovered: clean.coverage!.pages_crawled + 371 },
  };
  const none = () => false;

  it('says every page crawled is linked, not every page', () => {
    expect(seoSummary(clean, [], none)).toContain('every page is linked');
    expect(seoSummary(partial, [], none)).toContain('every page crawled is linked');
    expect(seoSummary(partial, [], none)).not.toContain('every page is linked');
  });

  it('says no orphan pages, nor every page within three clicks, only of the pages crawled', () => {
    const asCheck = (c: typeof clean) => ({
      ...CLEAN,
      checks: CLEAN.checks.map((x) => (x.id === CLEAN_CHECK ? c : x)),
    });
    const door = (c: typeof clean) =>
      resultView(asCheck(c), CLEAN_CHECK, { map: null }).doors.find(
        (d) => d.title === 'Site structure',
      )!.body;
    expect(door(clean)).toContain('No orphan pages, every page within three clicks');
    expect(door(partial)).toContain(
      'Of the pages crawled: no orphans, every one within three clicks',
    );
    expect(door(partial)).not.toContain('every page within three clicks');
  });

  it('heads the structure segment with no orphan pages among those crawled', () => {
    const asCheck = (c: typeof clean) => ({
      ...CLEAN,
      checks: CLEAN.checks.map((x) => (x.id === CLEAN_CHECK ? c : x)),
    });
    const heading = (c: typeof clean) =>
      JSON.stringify(structureView(asCheck(c), CLEAN_CHECK, {}, null));
    expect(heading(clean)).toContain('"No orphan pages"');
    expect(heading(partial)).toContain('No orphan pages among those crawled');
  });

  it('claims nothing of every page when the coverage is unknown', () => {
    expect(seoSummary({ ...clean, coverage: null }, [], none)).not.toContain(
      'every page is linked',
    );
  });

  it('says no orphan pages among those crawled', () => {
    expect(seoShortSummary(clean, [], none)).toContain('No orphan pages.');
    expect(seoShortSummary(partial, [], none)).toContain('No orphan pages among those crawled.');
  });
});
