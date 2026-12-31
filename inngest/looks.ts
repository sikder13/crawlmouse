/**
 * The monitoring looks (issue #641): three functions, registered while V2_MONITORING_ENGINE is on.
 *
 * `crawlmouse.look.robots-tick`, at 37 minutes past each hour: its one step, `due`, sends one
 * `look.robots.requested` per monitored site, with the event id `look-robots:{site}:{hour}`.
 *
 * `crawlmouse.look.robots-read`, per site and hour: `read` asks for robots.txt once and counts it into
 * the site's row for the day. One read of a site at a time, since a read counts on from the last.
 *
 * `crawlmouse.look.pages`, per daily, manual or deploy look: `post` sends the site's watched pages to the
 * worker as one access batch, and `wait-{p}` / `result-{p}` poll it (`PAGES_POLLS_S`). Where a page
 * answered 404 at an address never seen to work (issue #808), `spellings` asks its other spelling,
 * `post-again` sends those that answered as a second batch, and `wait-again-{p}` / `finish-{p}` poll that
 * one (`AGAIN_POLLS_S`) and settle the look. A look under way when these steps were added goes on: its
 * earlier steps are the same.
 *
 * A fourth, `crawlmouse.look.deploy` (issue #763), is registered while V2_WEBHOOKS_AND_DEPLOY_HOOKS is on
 * as well: per deploy a kept site's hook announced, `wait` sleeps until the look is due and `look` makes
 * it. One look of a site at a time, so a second event for a deploy finds the first one's row.
 *
 * The work is injected (apps/web/lib/v2/monitor/robots-functions.ts, watched-pages-look.ts and
 * deploy-look.ts): this package does not import the app.
 */
import { inngest } from './client';
import { sized } from './check';

export const ROBOTS_TICK_FN_ID = 'crawlmouse.look.robots-tick';
export const ROBOTS_READ_FN_ID = 'crawlmouse.look.robots-read';
export const PAGES_LOOK_FN_ID = 'crawlmouse.look.pages';

/** Seconds slept before each read of a page batch: 4 min 40 s in all, past the batch's 240 s. */
export const PAGES_POLLS_S: readonly number[] = [20, 20, 30, 30, 30, 30, 30, 30, 30, 30];
/** The same for a look's second batch, which holds few pages: 4 min 30 s in all. */
export const AGAIN_POLLS_S: readonly number[] = [10, 10, 20, 20, 30, 30, 30, 30, 30, 30, 30];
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

/** What the first batch leaves for `pagesFinish`: the changes found, and what the crawlers met. */
interface PagesWaiting {
  changed: number;
  access: Record<string, 'allowed' | 'blocked' | 'challenged' | 'refused'> | null;
}
/** A page whose other spelling answered. */
interface PageFound {
  id: string;
  slash: boolean;
  status: number;
}

export interface PagesLookSteps {
  pagesPost(siteId: string, lookId: string): Promise<{ skip: string } | { batchId: string }>;
  pagesResult(
    siteId: string,
    lookId: string,
    batchId: string,
    last: boolean,
  ): Promise<
    | { status: 'running' | 'failed' }
    | { status: 'done'; changed: number }
    | ({ status: 'waiting'; ids: string[] } & PagesWaiting)
  >;
  pagesSpellings(siteId: string, ids: readonly string[]): Promise<{ found: PageFound[] }>;
  pagesPostAgain(
    siteId: string,
    lookId: string,
    found: readonly PageFound[],
  ): Promise<{ batchId: string | null }>;
  /** `batchId` null: there is no second batch to wait for. */
  pagesFinish(
    siteId: string,
    lookId: string,
    waiting: PagesWaiting,
    found: readonly PageFound[],
    batchId: string | null,
    last: boolean,
  ): Promise<{ status: 'running' } | { status: 'done'; changed: number }>;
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
        if (read.status === 'running') continue;
        if (read.status !== 'waiting') return read;

        const { ids, changed, access } = read;
        const { found } = await step.run('spellings', async () =>
          sized('spellings', await work.pagesSpellings(siteId, ids)),
        );
        const { batchId } =
          found.length === 0
            ? { batchId: null }
            : await step.run('post-again', async () =>
                sized('post-again', await work.pagesPostAgain(siteId, lookId, found)),
              );
        const waits = batchId === null ? [0] : AGAIN_POLLS_S;
        for (const [n, wait] of waits.entries()) {
          if (wait > 0) await step.sleep(`wait-again-${n + 1}`, wait * 1000);
          const end = await step.run(`finish-${n + 1}`, async () =>
            sized(
              'finish',
              await work.pagesFinish(
                siteId,
                lookId,
                { changed, access },
                found,
                batchId,
                n === waits.length - 1,
              ),
            ),
          );
          if (end.status === 'done') return end;
        }
        break;
      }
      return { status: 'failed' as const };
    },
  );
}

export const DEPLOY_LOOK_FN_ID = 'crawlmouse.look.deploy';
/** Deploy looks at once: each reads one site's robots.txt. */
const DEPLOY_LOOKS_AT_ONCE = 4;

export interface DeployLookSteps {
  /** `at` is when the look was due, which names it on a retry. */
  deployLook(
    siteId: string,
    deployRef: string | null,
    at: string,
  ): Promise<{ skip: string } | { lookId: string }>;
}

export function createDeployLookFn(work: DeployLookSteps) {
  return inngest.createFunction(
    {
      id: DEPLOY_LOOK_FN_ID,
      retries: 3,
      concurrency: [{ key: 'event.data.siteId', limit: 1 }, { limit: DEPLOY_LOOKS_AT_ONCE }],
    },
    { event: 'look.deploy.requested' },
    async ({ event, step }) => {
      const { siteId, deployRef, at } = event.data;
      await step.sleepUntil('wait', at);
      return step.run('look', async () =>
        sized('look', await work.deployLook(siteId, deployRef, at)),
      );
    },
  );
}
