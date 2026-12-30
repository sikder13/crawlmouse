/**
 * The monitoring looks (issue #641): three functions, registered while V2_MONITORING_ENGINE is on.
 *
 * `crawlmouse.look.robots-tick`, at 37 minutes past each hour: its one step, `due`, sends one
 * `look.robots.requested` per monitored site, with the event id `look-robots:{site}:{hour}`.
 *
 * `crawlmouse.look.robots-read`, per site and hour: `read` asks for robots.txt once and counts it into
 * the site's row for the day. One read of a site at a time, since a read counts on from the last.
 *
 * `crawlmouse.look.pages`, per daily or manual look: `post` sends the site's watched pages to the worker
 * as one access batch, and `wait-{p}` / `result-{p}` poll it (`PAGES_POLLS_S`).
 *
 * The work is injected (apps/web/lib/v2/monitor/robots-functions.ts and watched-pages-look.ts): this
 * package does not import the app.
 */
import { inngest } from './client';
import { sized } from './check';

export const ROBOTS_TICK_FN_ID = 'crawlmouse.look.robots-tick';
export const ROBOTS_READ_FN_ID = 'crawlmouse.look.robots-read';
export const PAGES_LOOK_FN_ID = 'crawlmouse.look.pages';

/** Seconds slept before each read of a page batch: 4 min 40 s in all, past the batch's 240 s. */
export const PAGES_POLLS_S: readonly number[] = [20, 20, 30, 30, 30, 30, 30, 30, 30, 30];
/** Sites read at once: each read is one request to a different site. */
const ROBOTS_READS_AT_ONCE = 4;
/** Page looks at once, as the daily sentinel's watches are held. */
const PAGE_LOOKS_AT_ONCE = 4;

export interface RobotsLookSteps {
  robotsDue(hour: string): Promise<{ skip: string } | { sent: number }>;
  robotsRead(
    siteId: string,
    hour: string,
  ): Promise<{ skip: string } | { outcome: string; changes: number }>;
}

export interface PagesLookSteps {
  pagesPost(siteId: string, lookId: string): Promise<{ skip: string } | { batchId: string }>;
  pagesResult(
    siteId: string,
    lookId: string,
    batchId: string,
    last: boolean,
  ): Promise<{ status: 'running' | 'failed' } | { status: 'done'; changed: number }>;
}

const HOUR_MS = 60 * 60 * 1000;
/** The start of an instant's UTC hour, ISO. */
export const hourOf = (at: number): string =>
  new Date(Math.floor(at / HOUR_MS) * HOUR_MS).toISOString();

export function createRobotsTickFn(work: RobotsLookSteps, now: () => number = Date.now) {
  return inngest.createFunction(
    { id: ROBOTS_TICK_FN_ID, retries: 3, concurrency: { limit: 1 } },
    { cron: '37 * * * *' },
    async ({ event, step }) =>
      step.run('due', async () => {
        // The cron event's own time, so a late retry asks for the hour it was due in.
        const ts = (event as { ts?: unknown } | undefined)?.ts;
        return sized('due', await work.robotsDue(hourOf(typeof ts === 'number' ? ts : now())));
      }),
  );
}

export function createRobotsReadFn(work: RobotsLookSteps) {
  return inngest.createFunction(
    {
      id: ROBOTS_READ_FN_ID,
      retries: 3,
      concurrency: [{ key: 'event.data.siteId', limit: 1 }, { limit: ROBOTS_READS_AT_ONCE }],
    },
    { event: 'look.robots.requested' },
    async ({ event, step }) =>
      step.run('read', async () =>
        sized('read', await work.robotsRead(event.data.siteId, event.data.hour)),
      ),
  );
}

export function createPagesLookFn(work: PagesLookSteps) {
  return inngest.createFunction(
    { id: PAGES_LOOK_FN_ID, retries: 3, concurrency: { limit: PAGE_LOOKS_AT_ONCE } },
    { event: 'look.pages.requested' },
    async ({ event, step }) => {
      const { siteId, lookId } = event.data;
      const posted = await step.run('post', async () =>
        sized('post', await work.pagesPost(siteId, lookId)),
      );
      if ('skip' in posted) return posted;
      for (const [i, seconds] of PAGES_POLLS_S.entries()) {
        await step.sleep(`wait-${i + 1}`, seconds * 1000);
        const last = i === PAGES_POLLS_S.length - 1;
        const read = await step.run(`result-${i + 1}`, async () =>
          sized('result', await work.pagesResult(siteId, lookId, posted.batchId, last)),
        );
        if (read.status !== 'running') return read;
      }
      return { status: 'failed' as const };
    },
  );
}
