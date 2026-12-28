import { describe, expect, it } from 'vitest';
import { repairHistoryEnabled } from './repair-history';

describe('the repair-history switch, V2_REPAIR_HISTORY (issue #627)', () => {
  it('is off unset', () => {
    expect(repairHistoryEnabled({})).toBe(false);
  });

  it.each(['1', ' 1\n'])('is on for %j', (v) => {
    expect(repairHistoryEnabled({ V2_REPAIR_HISTORY: v })).toBe(true);
  });

  it.each(['', '0', 'true', 'yes', 'on', '2', '11'])('is off for %j', (v) => {
    expect(repairHistoryEnabled({ V2_REPAIR_HISTORY: v })).toBe(false);
  });

  it('reads the process environment by default, where the test runner leaves it unset', () => {
    expect(process.env.V2_REPAIR_HISTORY).toBeUndefined();
    expect(repairHistoryEnabled()).toBe(false);
  });
});
