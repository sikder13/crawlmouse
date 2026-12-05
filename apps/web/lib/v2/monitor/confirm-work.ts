/**
 * Owner rule R4: the second read's work, which `crawlmouse.alert.dispatch` (inngest/alerts.ts) runs
 * in steps before it sends a crawler-access alert.
 *
 * - `post(check, n)`: the check's own pages, one per template (`pickPages`, the sentinel's choice),
 *   as one worker access batch under the read's own id (`confirmCheckId`), which no `checks` row
 *   holds. Nothing of the read is stored. It does not apply the sentinel's own rules (paid tier,
 *   the hide switch): it serves the alert rules, which already decided this check may alert.
 * - `read(check, batch, changes)`: the batch's answer, judged against the check for each change
 *   (confirm.ts `judge`), with the time it was read.
 *
 * A paused crawl, no worker, a busy or paused worker and a check that is gone give no read
 * (`unread`); the alert then reads again once, and sends marked "seen once" if that fails too.
 */
import { stableId } from '@crawlmouse/engine/v2/pipeline';
import { IdentityRoleSchema, RobotsStateSchema, VerdictSchema } from '@crawlmouse/types/v2';
import { z } from 'zod';
import { batchIdOf, WorkerError, type WorkerClient } from '../../worker-client/types';
import { judge, type ConfirmChange, type Reading } from './confirm';
import { pickPages } from './sentinel';
import { SENTINEL_LOOK_BUDGET, type BaselineTest } from './sentinel-work';

/** The check that fired, as the second read needs it. */
export interface ConfirmTarget {
  siteId: string;
  host: string;
  tests: BaselineTest[];
  /** `checks.diff_inputs.robots_txt`. */
  robotsTxt: string | null;
}

export interface ConfirmStore {
  /** The check, its site's host, its access tests and the robots.txt it read; null when gone. */
  target(checkId: string): Promise<ConfirmTarget | null>;
  /** The check's changes among `ids`. */
  changes(checkId: string, ids: readonly string[]): Promise<ConfirmChange[]>;
}

export interface ConfirmDeps {
  store: ConfirmStore;
  paused(): boolean;
  now(): number;
  /** Null when no worker is configured. */
  worker(): WorkerClient | null;
  nonce(): string;
}

/** The id a second read's batch is posted under: one per check and attempt. */
export const confirmCheckId = (checkId: string, n: number): string =>
  stableId('alert_confirm', checkId, String(n));

/** What a second read's answer is read for; the rest of the worker's result is not kept. */
const ReadResultSchema = z.object({
  kind: z.literal('access'),
  robots: z.array(
    z.object({
      state: RobotsStateSchema,
      status: z.number().int().nullable(),
      from_cache: z.boolean(),
      body: z.string().nullable(),
      body_complete: z.boolean(),
    }),
  ),
  access_tests: z.array(
    z.object({
      identity_role: IdentityRoleSchema,
      ua: z.string().nullable(),
      template_key: z.string(),
      verdict: VerdictSchema,
      word_count: z.number().int().min(0).nullable(),
    }),
  ),
});

export type PostAnswer = { unread: string } | { batchId: string };
export type ReadAnswer =
  | { status: 'running' | 'failed' }
  | { status: 'done'; readings: Record<string, Reading>; at: string };

export function confirmWork(deps: ConfirmDeps) {
  return {
    async post(checkId: string, n: number): Promise<PostAnswer> {
      if (deps.paused()) return { unread: 'crawl_paused' };
      const target = await deps.store.target(checkId);
      if (target === null) return { unread: 'no_check' };
      const pages = pickPages(target.tests);
      if (pages.length === 0) return { unread: 'no_pages' };
      const worker = deps.worker();
      if (worker === null) return { unread: 'no_worker' };
      const id = confirmCheckId(checkId, n);
      try {
        const posted = await worker.postBatch({
          kind: 'access',
          check_id: id,
          site_id: target.siteId,
          site_host: target.host,
          batch: 0,
          nonce: deps.nonce(),
          budget: SENTINEL_LOOK_BUDGET,
          pages,
        });
        return { batchId: posted.batch_id };
      } catch (e) {
        if (e instanceof WorkerError && e.kind === 'batch_exists')
          return { batchId: batchIdOf(id, 0) };
        if (e instanceof WorkerError && e.kind === 'busy') return { unread: 'worker_busy' };
        if (e instanceof WorkerError && e.kind === 'paused') return { unread: 'worker_paused' };
        throw e;
      }
    },

    async read(
      checkId: string,
      batchId: string,
      changeIds: readonly string[],
    ): Promise<ReadAnswer> {
      const worker = deps.worker();
      if (worker === null) return { status: 'failed' };
      const poll = await worker.pollBatch(batchId);
      if (poll.status === 'running') return { status: 'running' };
      if (poll.status !== 'done') return { status: 'failed' };
      const parsed = ReadResultSchema.safeParse(poll.result);
      if (!parsed.success) return { status: 'failed' };
      const target = await deps.store.target(checkId);
      if (target === null) return { status: 'failed' };
      const changes = await deps.store.changes(checkId, changeIds);
      const second = { tests: parsed.data.access_tests, robots: parsed.data.robots };
      const check = { tests: target.tests, robotsTxt: target.robotsTxt };
      const readings: Record<string, Reading> = {};
      for (const id of changeIds) {
        const change = changes.find((c) => c.id === id);
        readings[id] = change ? judge(change, check, second) : 'unread';
      }
      return { status: 'done', readings, at: new Date(deps.now()).toISOString() };
    },
  };
}

export type ConfirmWork = ReturnType<typeof confirmWork>;
