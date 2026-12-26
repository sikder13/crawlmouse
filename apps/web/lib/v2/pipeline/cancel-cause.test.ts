/** Issue #586: when a `canceled` row's times rule out the run's time limit, and when they do not. */
import { describe, expect, it } from 'vitest';
import { CANCELLED_UNDER_S, timeLimitRuledOut } from './cancel-cause';
import { PACE } from './limits';

const START = '2026-12-09T10:00:00.000Z';
const after = (s: number) => new Date(Date.parse(START) + s * 1000).toISOString();

describe('timeLimitRuledOut', () => {
  it.each([
    ['cancelled before a run claimed it: one time for both', 0],
    ['three minutes in', 180],
    ['an hour in', 3600],
  ])('%s: the limit is ruled out', (_, s) => {
    expect(timeLimitRuledOut(START, after(s))).toBe(true);
  });

  it.each([
    ['two hours in, near the limit', 7200],
    // The run's limit counts from before its claim, so a timed-out row can hold less than the limit.
    ['the limit less every claim wait', PACE.finishS - PACE.claimWaits * PACE.claimWaitS],
    ['the limit', PACE.finishS],
    ['past the limit', PACE.finishS + 600],
  ])('%s: it is not', (_, s) => {
    expect(timeLimitRuledOut(START, after(s))).toBe(false);
  });

  it('turns at half the finish timeout', () => {
    expect(CANCELLED_UNDER_S).toBe(3710);
    expect(timeLimitRuledOut(START, after(3709))).toBe(true);
    expect(timeLimitRuledOut(START, after(3710))).toBe(false);
  });

  it('is not ruled out by a missing time, or by a stop before the start', () => {
    expect(timeLimitRuledOut(null, START)).toBe(false);
    expect(timeLimitRuledOut(START, null)).toBe(false);
    expect(timeLimitRuledOut(START, after(-1))).toBe(false);
  });
});
