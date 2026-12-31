/**
 * Row 23: the daily sentinel's work, which `crawlmouse.sentinel.tick` and `crawlmouse.sentinel.watch`
 * (inngest/sentinel.ts) run in steps.
 *
 * - `dispatch(hour, day)`: sends one `sentinel.watch` per site watched this hour: kept, live,
 *   unpaused, not staging, its account not marked for deletion and on a paid tier now
 *   (`effectiveTier`), whose `sentinelHour` is `hour`.
 * - `look(site, day, n)`: the latest full check's pages, one per template (`pickPages`), as one
 *   worker access batch under the look's own id (`lookCheckId`), which no `checks` row holds: the
 *   worker keeps batches in memory and reads no database.
 * - `result(baseline, batch)`: the batch's answer compared with that full check's (`movements`).
 *   While the monitoring engine is on for the account (`looks`, issue #641), the day's looks are one
 *   `daily_look` row, opened by look 1, which also asks for the site's watched pages. A move is written
 *   as an event only when look 2 sees one too; until then the row says `not_finished`. The look that
 *   ends the row stores each crawler's access with it (`crawlerAccess`), or robots.txt's own answer
 *   when it read no page (`declaredAccess`).
 * - `request(site, day)`: one full check, keyed on the watch's UTC day (`requestCheck`'s
 *   `sentinelDay`), within the day's ceiling on starts. Its diff and the existing alert rules raise
 *   the alert.
 *
 * `dispatch`, `look` and `request` do nothing while the sentinel is hidden
 * (`featureShown('sentinel')`) or crawling is paused; `result` only reads a look already posted.
 * `look` and `request` also apply `dispatch`'s site rule again to their one site, which may have
 * been removed, paused or downgraded since the tick picked it.
 */
import {
  CRAWLER_REGISTRY_V2,
  isAllowedByRobots,
  parseRobotsTxt,
  stableId,
} from '@crawlmouse/engine/v2/pipeline';
import { IdentityRoleSchema, VerdictSchema } from '@crawlmouse/types/v2';
import { z } from 'zod';
import { effectiveTier } from '../../entitlement-v2';
import { batchIdOf, WorkerError, type WorkerClient } from '../../worker-client/types';
import { clockFromAccountRow } from '../pipeline/load-for';
import type { LookEvent } from '../record/record-event';
import { dailyEvents, OURS, unreadLook, type DailyTest } from './daily-look';
import type { CrawlerAccess, LookResult, LookStore, StoredAccess } from './look-store';
import {
  movements,
  pickPages,
  sentinelHour,
  verdictClass,
  WORST,
  type Look,
  type TestedPage,
} from './sentinel';

/** A look's budget: a few pages as seven identities, well inside an access batch's. */
export const SENTINEL_LOOK_BUDGET = {
  max_requests: 120,
  max_bytes: 16 * 1024 * 1024,
  max_seconds: 120,
} as const;

/** Sites read per page of `watchableSites`. */
export const SENTINEL_PAGE = 200;

export interface WatchableSite {
  siteId: string;
  host: string;
  /** The account's row, as `clockFromAccountRow` reads it. */
  account: Record<string, unknown>;
}

export type BaselineTest = TestedPage & Look;

export interface SentinelStore {
  /**
   * One page of kept, live, unpaused, non-staging site rows in id order from `offset`,
   * `SENTINEL_PAGE` rows at most: `scanned` is how many rows the page read, and `sites` those of
   * them whose account is not marked for deletion. The scan ends on `scanned`, never on
   * `sites.length`, which the account filter can shorten.
   */
  watchableSites(offset: number): Promise<{ sites: WatchableSite[]; scanned: number }>;
  /** The site, when it passes the same rule as `watchableSites`; null otherwise. */
  watchableSite(siteId: string): Promise<WatchableSite | null>;
  /** The site's latest check whose crawler tests finished (owner rule R3), its host and its access tests; null for none. */
  baseline(
    siteId: string,
  ): Promise<{ checkId: string; host: string; tests: BaselineTest[] } | null>;
  /** A check's access tests. */
  testsOf(checkId: string): Promise<BaselineTest[]>;
}

/** What stores the day's look (issue #641); absent while the monitoring engine is off. */
export interface DailyLookDeps {
  /** Whether the engine is on for this account. */
  on(accountId: string): Promise<boolean>;
  store: Pick<LookStore, 'openDaily' | 'settle' | 'robotsLast'>;
  record(event: LookEvent): Promise<boolean>;
  /** Asks for the site's watched pages to be read, when it has any. */
  watchedPages(siteId: string, lookId: string): Promise<unknown>;
}

/** The stored look a batch belongs to, which `look` hands `result`. */
export interface StoredLook {
  siteId: string;
  lookId: string;
  n: number;
}

export interface SentinelDeps {
  looks?: DailyLookDeps;
  store: SentinelStore;
  shown(): boolean;
  paused(): boolean;
  now(): number;
  /** Null when no worker is configured. */
  worker(): WorkerClient | null;
  nonce(): string;
  /** The day's ceiling on check starts; false when reached or not counted. */
  global(): Promise<boolean>;
  /** `requestCheck` with trigger `scheduled` and `sentinelDay`; answers the check id. */
  request(siteId: string, day: string): Promise<string>;
  /** `inngest.send` for a list of events. */
  send(
    events: { id: string; name: 'sentinel.watch'; data: { siteId: string; day: string } }[],
  ): Promise<unknown>;
}

/** The id a look's batch is posted under: one per site, day and attempt. */
export const lookCheckId = (siteId: string, day: string, n: number): string =>
  stableId('sentinel_look', siteId, day, String(n));

/** What a look's answer is read for; the rest of the worker's result is not kept. */
const LookResultSchema = z.object({
  kind: z.literal('access'),
  access_tests: z.array(
    z.object({
      identity_role: IdentityRoleSchema,
      ua: z.string().nullable(),
      template_key: z.string(),
      verdict: VerdictSchema,
      word_count: z.number().int().min(0).nullable(),
      raw_status: z.number().int().nullish(),
    }),
  ),
});

/**
 * Each crawler's worst measured class over the pages tested, or null when no test tells of a crawler.
 * The control and the canary are ours, and a verdict about our own requests (`OURS`) or one not
 * measured says nothing of a crawler.
 */
export function crawlerAccess(
  tests: readonly Pick<Look, 'identity_role' | 'ua' | 'verdict'>[],
): CrawlerAccess | null {
  const worst = new Map<string, CrawlerAccess[string]>();
  for (const t of tests) {
    if (t.identity_role !== 'crawler' || t.ua === null || OURS.has(t.verdict)) continue;
    const met = verdictClass(t.verdict);
    if (met === 'unknown') continue;
    const had = worst.get(t.ua);
    if (had === undefined || WORST.indexOf(met) < WORST.indexOf(had)) worst.set(t.ua, met);
  }
  return worst.size > 0 ? Object.fromEntries(worst) : null;
}

/** Two sets of pages' worst classes as one. */
export function worstOf(a: CrawlerAccess | null, b: CrawlerAccess | null): CrawlerAccess | null {
  if (a === null || b === null) return a ?? b;
  const out = { ...a };
  for (const [ua, met] of Object.entries(b)) {
    const had = Object.hasOwn(out, ua) ? out[ua] : undefined;
    if (had === undefined || WORST.indexOf(met) < WORST.indexOf(had)) out[ua] = met;
  }
  return out;
}

/**
 * What a robots.txt says to each crawler of the registry: `blocked` when the group that binds it (its
 * own, else `*`, as `rulesOf` in robots-hourly.ts picks it) disallows the home page.
 */
export function declaredAccess(robotsTxt: string): CrawlerAccess {
  const robots = parseRobotsTxt(robotsTxt);
  return Object.fromEntries(
    CRAWLER_REGISTRY_V2.map((c) => [
      c.token,
      isAllowedByRobots(robots, c.robots_token, '/') ? 'allowed' : 'blocked',
    ]),
  );
}

/** `had` with what a robots.txt read at `at` says to each crawler. */
export function declaredRead(
  robotsTxt: string,
  at: string,
  had: StoredAccess | null = null,
): StoredAccess {
  const out: StoredAccess = { ...had };
  for (const [ua, met] of Object.entries(declaredAccess(robotsTxt)) as [
    string,
    'allowed' | 'blocked',
  ][]) {
    const before = out[ua];
    const reads = typeof before === 'object' ? before : {};
    out[ua] = { ...reads, [met]: [reads[met]?.[0] ?? at, at] };
  }
  return out;
}

/**
 * What a row holds with what its look then measured, the worse of the two for each crawler. A block in
 * robots.txt stays as declared, so a later read without the rule is known to end it.
 */
export function withMeasured(stored: StoredAccess | null, measured: CrawlerAccess): StoredAccess {
  const shut = Object.entries(stored ?? {}).filter(
    ([, met]) => typeof met === 'object' && met.blocked,
  );
  return { ...stored, ...measured, ...Object.fromEntries(shut) };
}

/** Whether any of our requests, the control's included, was served a page. */
const readAPage = (tests: readonly DailyTest[]): boolean =>
  tests.some((t) => verdictClass(t.verdict) === 'allowed');

/** Events a dispatch sends per request to Inngest. */
export const SENTINEL_SEND_CHUNK = 100;

export function sentinelWork(deps: SentinelDeps) {
  /** No look and no full check while the sentinel is hidden or crawling is paused. */
  const stopped = (): string | null =>
    !deps.shown() ? 'hidden' : deps.paused() ? 'crawl_paused' : null;
  /**
   * A paid site the sentinel may watch at `now`: the tier half of the rule. The store applies the
   * site and deletion half (`listed`, sentinel-store.ts); a change to either half belongs in both
   * `dispatch` and `stillWatched`, which is why both call this.
   */
  const watched = (s: WatchableSite, now: Date): boolean =>
    effectiveTier(clockFromAccountRow(s.account), now) !== 'free';
  /**
   * Whether a site picked by the tick may still be watched: a watch runs up to an hour after, and
   * the site may have been removed or paused, or its account downgraded or marked for deletion.
   */
  const stillWatched = async (siteId: string): Promise<WatchableSite | null> => {
    const s = await deps.store.watchableSite(siteId);
    return s !== null && watched(s, new Date(deps.now())) ? s : null;
  };
  const iso = (): string => new Date(deps.now()).toISOString();

  /** The day's stored look, opened by its first look; null while the engine is off for the account. */
  const storedLook = async (
    site: WatchableSite,
    day: string,
    n: number,
  ): Promise<StoredLook | null> => {
    if (!deps.looks || !(await deps.looks.on(site.account.id as string))) return null;
    const { siteId } = site;
    const lookId = await deps.looks.store.openDaily(siteId, day, iso());
    if (n === 1) await deps.looks.watchedPages(siteId, lookId);
    return { siteId, lookId, n };
  };
  const settle = async (
    look: StoredLook,
    result: LookResult,
    access: CrawlerAccess | null,
  ): Promise<void> => {
    await deps.looks?.store.settle(look.lookId, result, iso(), access);
  };
  /** Ends a look that read no page, with what the last robots.txt stored says to each crawler. */
  const settleUnread = async (
    look: StoredLook | null | undefined,
    result: LookResult,
  ): Promise<void> => {
    if (!look || !deps.looks) return;
    const robots = await deps.looks.store.robotsLast(look.siteId);
    await settle(look, result, robots && declaredAccess(robots.body));
  };

  /** Stores what the look's answer says, and writes its events before the row says `changed`. */
  const storeAnswer = async (
    look: StoredLook,
    baseline: readonly BaselineTest[],
    now: readonly DailyTest[],
  ): Promise<void> => {
    if (!deps.looks) return;
    const moved = movements(baseline, now).length > 0;
    // Seen once: the second look says whether it holds.
    if (moved && look.n === 1) return;
    const unread = unreadLook(now);
    // A page our control read, and no crawler's answer: neither measured nor left to robots.txt.
    if (unread) return readAPage(now) ? settle(look, unread, null) : settleUnread(look, unread);
    const events = moved ? dailyEvents(baseline, now) : [];
    for (const e of events) {
      await deps.looks.record({
        ...e,
        siteId: look.siteId,
        lookId: look.lookId,
        source: 'daily_look',
        detectedAt: iso(),
      });
    }
    await settle(
      look,
      { outcome: events.length > 0 ? 'changed' : 'unchanged' },
      crawlerAccess(now),
    );
  };

  return {
    /**
     * Sends one `sentinel.watch` per paid site due at `hour` on `day`, SENTINEL_SEND_CHUNK at a time,
     * each with the event id `sentinel-watch:{site}:{day}`, so a retry sends nothing twice. Answers
     * a count only: the list stays out of the step's output, however many sites are due.
     */
    async dispatch(hour: number, day: string): Promise<{ skip: string } | { watched: number }> {
      const stop = stopped();
      if (stop) return { skip: stop };
      const now = new Date(deps.now());
      const siteIds: string[] = [];
      for (let offset = 0; ; offset += SENTINEL_PAGE) {
        const page = await deps.store.watchableSites(offset);
        for (const s of page.sites) {
          if (sentinelHour(s.siteId) === hour && watched(s, now)) siteIds.push(s.siteId);
        }
        if (page.scanned < SENTINEL_PAGE) break;
      }
      for (let i = 0; i < siteIds.length; i += SENTINEL_SEND_CHUNK) {
        await deps.send(
          siteIds.slice(i, i + SENTINEL_SEND_CHUNK).map((siteId) => ({
            id: `sentinel-watch:${siteId}:${day}`,
            name: 'sentinel.watch' as const,
            data: { siteId, day },
          })),
        );
      }
      return { watched: siteIds.length };
    },

    /**
     * Look `n` on `day`: the latest full check's pages, one per template, posted to the worker as
     * one access batch. A worker that is busy or paused gives no evidence, and the look is skipped. A batch
     * the worker already holds under this look's id (a retry after a lost answer) is read, not
     * posted again.
     */
    async look(
      siteId: string,
      day: string,
      n: number,
    ): Promise<{ skip: string } | { batchId: string; baseline: string; look?: StoredLook }> {
      const stop = stopped();
      if (stop) return { skip: stop };
      const site = await stillWatched(siteId);
      if (site === null) return { skip: 'not_watched' };
      const stored = await storedLook(site, day, n);
      const skipped = async (reason: string) => {
        await settleUnread(stored, { outcome: 'failed', reason });
        return { skip: reason };
      };
      const base = await deps.store.baseline(siteId);
      if (base === null) return skipped('no_baseline');
      const pages = pickPages(base.tests);
      if (pages.length === 0) return skipped('no_pages');
      const worker = deps.worker();
      if (worker === null) return skipped('no_worker');
      const checkId = lookCheckId(siteId, day, n);
      const look = stored ? { look: stored } : {};
      try {
        const posted = await worker.postBatch({
          kind: 'access',
          check_id: checkId,
          site_id: siteId,
          site_host: base.host,
          batch: 0,
          nonce: deps.nonce(),
          budget: SENTINEL_LOOK_BUDGET,
          pages,
        });
        return { batchId: posted.batch_id, baseline: base.checkId, ...look };
      } catch (e) {
        if (e instanceof WorkerError && e.kind === 'batch_exists') {
          return { batchId: batchIdOf(checkId, 0), baseline: base.checkId, ...look };
        }
        if (e instanceof WorkerError && e.kind === 'busy') return skipped('worker_busy');
        if (e instanceof WorkerError && e.kind === 'paused') return skipped('worker_paused');
        throw e;
      }
    },

    /**
     * The look's answer compared with `baseline`, the full check its look was made from. `look` is the
     * stored look `look()` answered with, when it did.
     */
    async result(
      baseline: string,
      batchId: string,
      look?: StoredLook,
    ): Promise<{ status: 'running' | 'failed' } | { status: 'done'; moved: number }> {
      const failed = async (reason: string) => {
        await settleUnread(look, { outcome: 'failed', reason });
        return { status: 'failed' as const };
      };
      const worker = deps.worker();
      if (worker === null) return failed('no_worker');
      const poll = await worker.pollBatch(batchId);
      if (poll.status === 'running') return { status: 'running' };
      if (poll.status !== 'done') return failed('worker_failed');
      const parsed = LookResultSchema.safeParse(poll.result);
      if (!parsed.success) return failed('worker_failed');
      const tests = await deps.store.testsOf(baseline);
      if (look) await storeAnswer(look, tests, parsed.data.access_tests);
      return { status: 'done', moved: movements(tests, parsed.data.access_tests).length };
    },

    /** One full check of the site on `day`, the watch event's day. */
    async request(siteId: string, day: string): Promise<{ skip: string } | { checkId: string }> {
      const stop = stopped();
      if (stop) return { skip: stop };
      if (!(await stillWatched(siteId))) return { skip: 'not_watched' };
      if (!(await deps.global())) return { skip: 'capacity' };
      return { checkId: await deps.request(siteId, day) };
    },
  };
}

export type SentinelWork = ReturnType<typeof sentinelWork>;
