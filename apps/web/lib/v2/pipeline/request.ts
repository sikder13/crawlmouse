/**
 * requestCheck (CC-20b D13): the pipeline's entry point. It writes the `checks` row (`queued`) and
 * sends `check.requested` with ARCH-2 §4.1's idempotency id. Caps are not enforced here (CC-26b's
 * route does), and no route calls it in this step.
 */
import { canonicalizeUrl } from '@crawlmouse/engine/v2/pipeline';
import type { Check } from '@crawlmouse/types/v2';
import type { CheckRequested } from '../../../../../inngest/check-events';
import { ANONYMOUS_EXPIRY_HOURS } from './anonymous-expiry';
import { MANUAL_BUCKET_S } from './deploy-bucket';
import { bucketedKey, checkIdOfKey, freshKey } from './ids';
import { pageCapFor } from './page-cap';
import { checkGradeVersion } from '../readable-point';
import type { PipelineStore } from './store';

export interface RequestDeps {
  store: Pick<PipelineStore, 'requestSite' | 'accountClock' | 'insertQueued' | 'checkStatus'>;
  send(event: { id: string; name: 'check.requested'; data: CheckRequested }): Promise<unknown>;
  /** Milliseconds since the epoch. */
  now(): number;
  /** A fresh check id, for a request that is not bucketed. */
  newId(): string;
  /**
   * Where V2_READABLE_POINT, V2_AI_LETTER_THREE_PARTS and V2_FAIR_RULES are read (readable-point.ts,
   * ai-letter.ts, fair-rules.ts); the process environment when left out.
   */
  env?: Readonly<Record<string, string | undefined>>;
}

export interface CheckRequest {
  siteId: string;
  trigger: Check['trigger'];
  requestedByUserId?: string;
  /**
   * Row 23: a check the daily sentinel starts, on this UTC day (`YYYY-MM-DD`). Keyed
   * `check:{site}:sentinel:{day}` instead of the trigger's own bucket, so the sentinel starts one
   * check per site per day at most, and never takes the id of the site's coming scheduled check.
   */
  sentinelDay?: string;
  /**
   * Row 17: a full render a member asked for. The request has already taken the month's use under
   * `checkId` (`take_full_render` is keyed on the check), so the check is queued under that id, never
   * a bucket's, and its event carries `fullRender`.
   */
  fullRender?: { checkId: string };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

const HOUR_MS = 60 * 60 * 1000;

/** Where a site's crawl starts: its host's root, in the engine's canonical spelling. */
export const homepageOf = (host: string): string => canonicalizeUrl(`https://${host}/`);

/**
 * Inserts the check (`on conflict (id) do nothing`) and sends the event, whose `id` Inngest
 * deduplicates on. `created` says whether this call inserted the row.
 *
 * Retries (correctness 7). A bucketed request (`manual`, `fix_recheck`, `deploy` and `scheduled` for
 * a kept site) takes its check id from its key, so a retry in the same bucket after a send that failed
 * finds the row and sends the same event id, and the run starts once. A request keyed by a fresh check
 * id (`first_audit`, and any request for a site no account keeps) has no such key: a retry writes a
 * second row and sends a second event. Its caller (CC-22b) needs an idempotency key of its own.
 */
export async function requestCheck(
  deps: RequestDeps,
  req: CheckRequest,
): Promise<{ checkId: string; created: boolean }> {
  const site = await deps.store.requestSite(req.siteId);
  const now = deps.now();
  const kept = site.account_id !== null;
  const keyed = { siteId: site.id, kept };
  if (req.sentinelDay !== undefined && (!kept || !DAY.test(req.sentinelDay))) {
    throw new Error(`requestCheck: no sentinel check for site ${site.id} on ${req.sentinelDay}`);
  }
  const key = (at: number) =>
    req.sentinelDay !== undefined
      ? `check:${site.id}:sentinel:${req.sentinelDay}`
      : bucketedKey({ ...keyed, trigger: req.trigger, now: at, nextCheckAt: site.next_check_at });
  let bucketed = req.fullRender === undefined ? key(now) : null;
  // D11: a re-check whose bucket's check has left `queued` (started or ended) goes to the next
  // bucket, so asking again is a new check rather than the one already under way. Only when the
  // store reads statuses (`checkStatus`); without it the bucket is kept.
  if (
    bucketed !== null &&
    (req.trigger === 'manual' || req.trigger === 'fix_recheck') &&
    deps.store.checkStatus !== undefined
  ) {
    const status = await deps.store.checkStatus(checkIdOfKey(bucketed));
    if (status !== null && status !== 'queued') bucketed = key(now + MANUAL_BUCKET_S * 1000);
  }
  const checkId =
    req.fullRender !== undefined
      ? req.fullRender.checkId
      : bucketed === null
        ? deps.newId()
        : checkIdOfKey(bucketed);
  const at = new Date(now).toISOString();
  // Row 16: the cap is the keeping account's plan's, read before the insert, so a read that fails
  // leaves no queued check without its event.
  const clock = site.account_id === null ? null : await deps.store.accountClock(site.account_id);
  const pageCap = pageCapFor(clock, new Date(now));
  const created = await deps.store.insertQueued({
    id: checkId,
    site_id: site.id,
    trigger: req.trigger,
    // The engine's GRADE_VERSION, or the version of the grading switches that are on.
    grade_version: checkGradeVersion(deps.env),
    queued_at: at,
    // Q9: a queued check has a heartbeat from the start, so the reaper can tell it is waiting.
    heartbeat_at: at,
    expires_at: kept ? null : new Date(now + ANONYMOUS_EXPIRY_HOURS * HOUR_MS).toISOString(),
  });
  await deps.send({
    id: bucketed ?? freshKey(keyed, checkId),
    name: 'check.requested',
    data: {
      checkId,
      siteId: site.id,
      accountId: site.account_id,
      host: site.host,
      homepageUrl: homepageOf(site.host),
      trigger: req.trigger,
      pageCap,
      ...(req.requestedByUserId === undefined ? {} : { requestedByUserId: req.requestedByUserId }),
      ...(req.fullRender === undefined ? {} : { fullRender: true as const }),
    },
  });
  return { checkId, created };
}
