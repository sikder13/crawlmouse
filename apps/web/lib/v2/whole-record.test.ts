/**
 * The structure preview's record holds a row for each page its check crawled (issue #532), and the
 * rows a fixture holds are unchanged in it.
 */
import { PageResultSchema } from '@crawlmouse/types/v2';
import { describe, expect, it } from 'vitest';
import { findCheck, fixture, type FixtureName } from './fixtures';
import { CHECKS } from './recordings';
import { wholeRecord } from './whole-record';

const CASES: [FixtureName, string, number, number][] = [
  ['bad-site', CHECKS.badFirstAudit, 16, 214],
  ['clean-site', CHECKS.cleanFirstAudit, 2, 38],
  ['challenged-site', CHECKS.challengedFirstAudit, 0, 96],
];

describe.each(CASES)('wholeRecord of %s', (name, checkId, held, crawled) => {
  const d = fixture(name);
  const of = (rows: typeof d.page_results) => rows.filter((p) => p.check_id === checkId);
  const rows = of(wholeRecord(d, checkId).page_results);

  it(`holds ${crawled} pages where the fixture holds ${held}, each at its own URL`, () => {
    expect(of(d.page_results)).toHaveLength(held);
    expect(rows).toHaveLength(crawled);
    expect(findCheck(d, checkId).coverage!.pages_crawled).toBe(crawled);
    expect(new Set(rows.map((p) => p.url)).size).toBe(crawled);
  });

  it('keeps the rows the fixture holds, and adds rows of the contract’s shape', () => {
    expect(rows.filter((_, i) => i < held)).toEqual(of(d.page_results));
    for (const p of rows) expect(PageResultSchema.safeParse(p).success, p.url).toBe(true);
  });

  it('holds each template’s pages, as the check counts them', () => {
    for (const t of findCheck(d, checkId).coverage!.templates) {
      const n = rows.filter((p) => p.template_key === t.template_key).length;
      expect(n, t.template_key).toBe(t.pages);
    }
  });
});

it('leaves a check with no recording as it is', () => {
  const d = fixture('built-site');
  expect(wholeRecord(d, d.checks[0]!.id)).toBe(d);
});
