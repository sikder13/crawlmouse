/**
 * Time bounds that are read without loading the function that runs by them. This module imports
 * nothing, so a page that reads one of these numbers does not load the background job.
 *
 * - Row 17's full render: its time bounds and event ids, apart from inngest/full-render.ts so the check
 *   function can read them without loading the engine.
 * - The check's waits and bounds (`PACE` and the three beside it), apart from inngest/check.ts so the
 *   app can read them without loading runCheck. check.ts re-exports them, and its comments there give
 *   the reason for each number.
 */

/** The longest a full render runs, wall time: a chunk starts only while a chunk step's time is left. */
export const FULL_RENDER_WALL_S = 1800;

/** The most one chunk step renders for: its deadline, under 300 s (the route's maxDuration is 800 s). */
export const FULL_RENDER_STEP_S = 240;

/**
 * How long the check's run waits for the full render's end: its wall time, its last step and its merge.
 * The check's finish timeout (PACE.finishS) holds this beside its own plan.
 */
export const FULL_RENDER_WAIT_S = FULL_RENDER_WALL_S + 360;

/** One request per check: Inngest keeps an event id 24 hours. */
export const fullRenderRequestedEventId = (checkId: string): string =>
  `check-render-full:${checkId}`;
export const fullRenderDoneEventId = (checkId: string): string =>
  `check-render-full-done:${checkId}`;

/** The check's wait budget: the busy waiting its time plan makes up for (check.ts). */
export const QUEUE_WAIT_MAX_S = 900;

/** The check orchestration's waits and bounds, in seconds unless named otherwise (check.ts). */
export const PACE = {
  pollStartS: 5,
  pollMaxS: 30,
  signalWaitS: 60,
  pollGraceS: 60,
  busyWaitS: 30,
  claimWaitS: 60,
  claimWaits: 5,
  discoverS: 60,
  finishS: 7420,
  maxCrawlBatches: 44,
} as const;

/** A check above this many pages is large (check.ts). */
export const LARGE_CHECK_ABOVE = 500;

/** The latest a check's first crawl batch is taken, from its first claim attempt (check.ts). */
export const FIRST_ACCEPT_BY_S =
  PACE.claimWaits * PACE.claimWaitS + PACE.discoverS + QUEUE_WAIT_MAX_S;
