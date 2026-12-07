import { afterEach, describe, expect, it, vi } from 'vitest';
import { phaseTimer, SLOW_BUILD_MS, warnIfSlow } from './build-timing';

afterEach(() => vi.restoreAllMocks());

/** A clock that reads the given times in turn. */
function clockOf(...times: number[]) {
  let i = 0;
  return () => times[Math.min(i++, times.length - 1)]!;
}

describe('phaseTimer', () => {
  it('gives each phase the time since the one before, and the total since it started', () => {
    const timer = phaseTimer(clockOf(1_000, 3_000, 3_500, 9_500));
    timer.end('load');
    timer.end('assemble');
    timer.end('grade');
    expect(timer.report()).toEqual({
      total_ms: 8_500,
      phases_ms: { load: 2_000, assemble: 500, grade: 6_000 },
    });
  });
});

describe('warnIfSlow', () => {
  const report = (total_ms: number) => ({ total_ms, phases_ms: { load: 1, grade: total_ms - 1 } });

  it('is 60% of the 300 s the route allowed until note 086', () => {
    expect(SLOW_BUILD_MS).toBe(180_000);
  });

  it('logs nothing at the bound', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(
      warnIfSlow({ checkId: 'c', gradeVersion: '2.0.0', pages: 3 }, report(SLOW_BUILD_MS)),
    ).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it('logs one warning past it, with the check, its version, its pages and the phase timings', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const r = report(SLOW_BUILD_MS + 1);
    expect(warnIfSlow({ checkId: 'cc39', gradeVersion: '2.3.0', pages: 1987 }, r)).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(warn.mock.calls[0]![0] as string)).toEqual({
      event: 'build.slow',
      check_id: 'cc39',
      grade_version: '2.3.0',
      pages: 1987,
      limit_ms: SLOW_BUILD_MS,
      total_ms: SLOW_BUILD_MS + 1,
      phases_ms: { load: 1, grade: SLOW_BUILD_MS },
    });
  });
});
