/**
 * The build step's phase timings, and a warning when the build runs long (note 086 item 6). The
 * route's `maxDuration` was 300 s until note 086 raised it to 800 s as margin; a build past 60% of
 * the 300 s is logged with where its time went, so a slow site is seen well before the limit. A
 * build that does reach the limit fails `internal`, which onFailure reports (inngest/check.ts
 * REPORTED_FAILURES).
 */

/** 60% of the 300 s the route allowed until note 086. */
export const SLOW_BUILD_MS = 180_000;

export interface PhaseReport {
  total_ms: number;
  phases_ms: Record<string, number>;
}

/** Times phases in order on `now`: each ended phase takes the time since the one before it. */
export function phaseTimer(now: () => number) {
  const start = now();
  let last = start;
  const phases: [string, number][] = [];
  return {
    end(phase: string) {
      const t = now();
      phases.push([phase, t - last]);
      last = t;
    },
    report(): PhaseReport {
      return { total_ms: last - start, phases_ms: Object.fromEntries(phases) };
    },
  };
}

/** Logs `build.slow` when the build took more than SLOW_BUILD_MS; true when it did. */
export function warnIfSlow(
  check: { checkId: string; gradeVersion: string; pages: number },
  { total_ms, phases_ms }: PhaseReport,
): boolean {
  if (total_ms <= SLOW_BUILD_MS) return false;
  console.warn(
    JSON.stringify({
      event: 'build.slow',
      check_id: check.checkId,
      grade_version: check.gradeVersion,
      pages: check.pages,
      limit_ms: SLOW_BUILD_MS,
      total_ms,
      phases_ms,
    }),
  );
  return true;
}
