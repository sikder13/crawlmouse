/**
 * `nextMonthly` mirrors `next_check_after`'s monthly branch (migration v2_028): the first given
 * weekday of a month at the hour, strictly after now, in the account's zone.
 */
import { describe, expect, it } from 'vitest';
import { nextMonthly } from './format';

const fri6 = { iso_weekday: 5, hour_local: 6 };

describe('nextMonthly', () => {
  it("is this month's first Friday while it is still ahead", () => {
    expect(nextMonthly(fri6, '2026-11-01T12:00:00Z', 'UTC')).toBe('2026-11-06T06:00:00.000Z');
  });
  it("is next month's once this month's has passed", () => {
    expect(nextMonthly(fri6, '2026-11-08T15:00:00Z', 'UTC')).toBe('2026-12-04T06:00:00.000Z');
  });
  it('is strictly after now: at the very instant it moves on a month', () => {
    expect(nextMonthly(fri6, '2026-11-06T06:00:00Z', 'UTC')).toBe('2026-12-04T06:00:00.000Z');
  });
  it("reads the hour on the zone's clock", () => {
    // 06:00 in New York on Fri 4 Dec 2026 (EST, UTC-5) is 11:00 UTC.
    expect(nextMonthly(fri6, '2026-11-08T15:00:00Z', 'America/New_York')).toBe(
      '2026-12-04T11:00:00.000Z',
    );
  });
  it('takes a month that starts on the weekday', () => {
    // 1 Jan 2027 is a Friday.
    expect(nextMonthly(fri6, '2026-12-05T00:00:00Z', 'UTC')).toBe('2027-01-01T06:00:00.000Z');
  });
});
