/**
 * The bounds of the line of big audits (big-line.ts), in a module that imports nothing: the running
 * page's copy says the first, and that copy is bundled into a client component, which `limits.ts`
 * cannot be (the same split as `anonymous-expiry.ts`); and spec.ts, which prints both, is run outside
 * the app, where big-line.ts's server-only import does not resolve.
 */

/** Checks with a page cap over LARGE_CHECK_ABOVE that run at once; the others wait in line. */
export const BIG_AUDITS_AT_ONCE = 4;

/**
 * A queued check holds its place while its heartbeat is this recent. One in line writes it at each
 * claim attempt, a minute apart; one whose run died, or never started, stops holding the others up
 * after this, long before the reaper fails it.
 */
export const LINE_FRESH_S = 300;
