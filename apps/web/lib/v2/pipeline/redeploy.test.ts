/**
 * #299's follow-up (CTO note 077): a check whose continuation met another worker release ended with
 * what the earlier release read, and the other release's batch row is kept but not built. Its page
 * says so, from the rows: `crawlerUpdated` is whether a read batch row names another release than
 * the first in batch order.
 */
import { describe, expect, it } from 'vitest';
import { crawlerUpdated } from './redeploy';

const row = (batch: number, release: string | null, status = 'done') => ({
  batch,
  status,
  summary: release === undefined ? {} : { pages: 1, release },
});

describe('crawlerUpdated: a read batch of another release than the first', () => {
  it('is false for one release, for rows that name none, and for no rows', () => {
    expect(crawlerUpdated([row(1, 'aaa'), row(2, 'aaa'), row(3, null)])).toBe(false);
    expect(crawlerUpdated([row(1, null), row(2, null)])).toBe(false);
    expect(crawlerUpdated([])).toBe(false);
  });

  it.each([
    ['the last batch', [row(1, 'aaa'), row(2, 'aaa'), row(3, 'bbb')]],
    ['a middle batch', [row(1, 'aaa'), row(2, 'bbb'), row(3, 'aaa')]],
    ['rows out of order', [row(5, 'bbb'), row(1, 'aaa'), row(2, 'aaa')]],
    ['after rows that name none', [row(1, null), row(2, 'aaa'), row(3, 'bbb')]],
  ])('is true when %s names another release', (_, rows) => {
    expect(crawlerUpdated(rows)).toBe(true);
  });

  it('reads only batches that were read: a posted or failed row says nothing', () => {
    expect(crawlerUpdated([row(1, 'aaa'), row(2, 'bbb', 'posted')])).toBe(false);
    expect(crawlerUpdated([row(1, 'aaa'), row(2, 'bbb', 'failed')])).toBe(false);
  });

  it('ignores a summary it cannot read', () => {
    expect(crawlerUpdated([row(1, 'aaa'), { batch: 2, status: 'done', summary: 'x' }])).toBe(false);
  });
});
