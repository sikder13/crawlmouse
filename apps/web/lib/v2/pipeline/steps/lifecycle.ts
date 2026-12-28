/**
 * The steps that start and end a check outside its batches: claim, discover and fail, and what the
 * cancel handler and the reaper run.
 */
import type {
  CancelledCheck,
  CancelledRun,
  CheckSteps,
  ClaimedSite,
  FailOutput,
} from '../../../../../../inngest/check';
import type { FailureReason } from '../../../../../../inngest/check-events';
import type { ReapedCheck } from '../../../../../../inngest/check-reaper';
import { isCrawlPaused } from '../../../crawl-pause';
import { BIG_AUDITS_AT_ONCE } from '../big-audits';
import { othersRunning, placeInLine } from '../big-line';
import { discoverSeeds } from '../discover';
import { putJson } from '../evidence';
import { LARGE_CHECK_ABOVE, REAP_AFTER_S, RESUME_GRACE_S } from '../limits';
import { homepageOf } from '../request';
import type { PipelineStore } from '../store';
import type { StepDeps } from './deps';
import { releaseOfRows } from './batches';
import { storeRecheckOriginals } from './history';
import { progressOf } from './progress';
import { iso, pathOf } from './stored';

const NOTHING_YET = { pagesCrawled: 0, linksFound: 0, discovered: null, waitingSince: null };

export function lifecycleSteps(
  deps: StepDeps,
): Pick<CheckSteps, 'claim' | 'discover' | 'fail' | 'requeue' | 'defer' | 'resume'> {
  return {
    /**
     * CRAWL_PAUSED first (v1's rule, Q12), then `claim_check`. `at` is this attempt's time; the first
     * attempt's is the time plan's zero. A claimed check's site is read back from the database.
     *
     * A big check is claimed only while it has a place (big-line.ts); without one it stays queued,
     * `in_line`. The count and the claim are two statements, so the count is read again after the
     * claim: a check that finds BIG_AUDITS_AT_ONCE others running puts itself back in line. Of checks
     * claimed at one moment the last to read sees the rest, so no more than that stay running.
     */
    async claim(event, { runId, startedAt }) {
      const at = deps.now();
      if (isCrawlPaused(deps.env)) return { outcome: 'paused', at };
      const big = event.pageCap > LARGE_CHECK_ABOVE;
      if (big && placeInLine(await deps.store.openChecks(), event.checkId, at) !== null) {
        await deps.store.stayQueued(event.checkId, iso(at));
        return { outcome: 'in_line', at };
      }
      const elapsed = startedAt === null ? 0 : at - startedAt;
      const outcome = await deps.store.claim(
        event.checkId,
        runId,
        progressOf('robots_and_sitemap', NOTHING_YET, elapsed),
      );
      if (outcome !== 'claimed') return { outcome, at };
      if (
        big &&
        othersRunning(await deps.store.openChecks(), event.checkId) >= BIG_AUDITS_AT_ONCE
      ) {
        // Not requeued: it was cancelled since the claim.
        const back = await deps.store.requeue(event.checkId, runId, iso(at));
        return { outcome: back ? 'in_line' : 'gone', at };
      }
      return { outcome, at, site: await claimedSite(deps.store, event.checkId) };
    },

    async discover(event, so) {
      const { seeds, sitemapUrls, robotsTxt } = await discoverSeeds(
        event.homepageUrl,
        deps.discover,
      );
      await putJson(deps.evidence, pathOf(event, 'seeds'), seeds);
      // Issue #627: on a re-check with the repair history on, the pages its fixes were found on.
      await storeRecheckOriginals(deps, event);
      const at = deps.now();
      const discovered = { sitemap_urls: sitemapUrls, robots_txt: robotsTxt };
      await deps.store.progress(
        event.checkId,
        progressOf('homepage', { ...so, discovered }, at - so.startedAt),
        iso(at),
      );
      return { seeds: seeds.length, sitemap_urls: sitemapUrls, robots_txt: robotsTxt, at };
    },

    fail: (event, reason) => failCheck(deps.store, event.checkId, reason),

    /**
     * F-260: the check queued again for its one retry, by the run that claimed it; then the first
     * run's stored batch results and the planning summary of them removed, named from its batch rows
     * as expiry and the purge name a check's objects (keep.ts `objectNames`), and only then the rows
     * deleted. Nothing is removed for a check that is another run's or has ended. A retried step finds
     * the check queued with no run and the rows that are left, and removes again.
     */
    async requeue(event, runId) {
      if (!(await deps.store.requeue(event.checkId, runId, iso(deps.now())))) {
        return { requeued: false };
      }
      const rows = await deps.store.batches(event.checkId);
      if (rows.length > 0) {
        await deps.evidence.remove([
          ...rows.map((r) => pathOf(event, `batch-${r.batch}`)),
          pathOf(event, 'crawl-plan'),
        ]);
      }
      await deps.store.deleteBatches(event.checkId);
      return { requeued: true };
    },

    /**
     * R1: the check deferred until `resumeInMs` from now, by the run that claimed it. A retried step
     * whose first attempt deferred the check finds it deferred, and answers the time that attempt
     * stored, so the continuation is sent for the time the check is deferred until.
     */
    async defer(event, runId, resumeInMs) {
      const now = deps.now();
      const until = now + resumeInMs;
      if (await deps.store.defer(event.checkId, runId, iso(until), iso(now))) {
        return { deferred: true, until };
      }
      const check = await deps.store.check(event.checkId);
      if (check.status !== 'deferred' || check.deferred_until === null) return { deferred: false };
      return { deferred: true, until: Date.parse(check.deferred_until) };
    },

    /**
     * R1: a deferred check queued again for its continuation's run, which claims it next, with the
     * worker release its earlier runs' read batches name, which the run holds its own batches to.
     */
    async resume(event) {
      if (!(await deps.store.resume(event.checkId, iso(deps.now())))) return { resumed: false };
      return { resumed: true, release: releaseOfRows(await deps.store.batches(event.checkId)) };
    },
  };
}

/** A claimed check's site as the database holds it: the row's site, its account and host. */
async function claimedSite(
  store: Pick<PipelineStore, 'siteOf' | 'requestSite'>,
  checkId: string,
): Promise<ClaimedSite> {
  const siteId = await store.siteOf(checkId);
  if (siteId === null) throw new Error(`claim: check ${checkId} has no row after its claim`);
  const site = await store.requestSite(siteId);
  return {
    siteId: site.id,
    accountId: site.account_id,
    host: site.host,
    homepageUrl: homepageOf(site.host),
  };
}

/**
 * The words migrations 20261122000002 (`site_unreachable`, `nothing_read`) and 20261203000002
 * (`not_resumed`) add. The app deploys on merge and the owner applies the migration after it, so for
 * a while `fail_check` refuses them. A check thrown out of its build has onFailure as its one writer:
 * without this it would stay `running`, holding its site, until the reaper; a deferred check that
 * did not resume would make the reaper's step throw on every run. Delete each word once its
 * migration is applied in production.
 */
const AWAITING_MIGRATION: readonly FailureReason[] = [
  'site_unreachable',
  'nothing_read',
  'not_resumed',
];
const WORD_REFUSED = /the reason is not one of check_failure_reasons\(\)/;

/**
 * `fail_check` with `reason`; `fallback` if the database does not list that word yet, then `as`
 * says so.
 */
async function failWith(
  store: Pick<PipelineStore, 'fail'>,
  checkId: string,
  reason: FailureReason,
  fallback: FailureReason,
): Promise<{ failed: boolean; as?: FailureReason }> {
  try {
    return { failed: await store.fail(checkId, reason, null) };
  } catch (error) {
    const refused = error instanceof Error && WORD_REFUSED.test(error.message);
    if (!refused || !AWAITING_MIGRATION.includes(reason)) throw error;
    return { failed: await store.fail(checkId, fallback, null), as: fallback };
  }
}

/**
 * Fails the check by its id unless it has ended; what runCheck's `fail` and onFailure run. A failed
 * check's site is read from its row, so check.failed names the site the database holds it under,
 * whatever the event said (security 6). A word the database does not list yet is stored as
 * `fallback` (AWAITING_MIGRATION).
 */
export async function failCheck(
  store: Pick<PipelineStore, 'fail' | 'siteOf' | 'giveBackFullRender'>,
  checkId: string,
  reason: FailureReason,
  fallback: FailureReason = 'internal',
): Promise<FailOutput> {
  const { failed, as } = await failWith(store, checkId, reason, fallback);
  if (!failed) return { failed: false };
  // Row 17: a full render is refunded when its run fails (CTO note 064); none held, nothing given.
  await store.giveBackFullRender(checkId);
  const siteId = await store.siteOf(checkId);
  if (siteId === null) throw new Error(`fail: check ${checkId} has no row after it failed`);
  return as ? { failed: true, siteId, as } : { failed: true, siteId };
}

/**
 * The cancel handler's work: the triggering event's check failed `canceled`, whether or not a run had
 * claimed it; without that id, the check the run claimed. Null when no check is failed `canceled`.
 */
export async function failCancelled(
  store: Pick<PipelineStore, 'checkOfRun' | 'fail' | 'siteOf' | 'giveBackFullRender'>,
  run: CancelledRun,
): Promise<CancelledCheck | null> {
  if (run.checkId !== null) {
    const out = await failCheck(store, run.checkId, 'canceled');
    return out.failed ? { checkId: run.checkId, siteId: out.siteId } : null;
  }
  const claimed = await store.checkOfRun(run.runId);
  if (claimed === null) return null;
  if (!(await store.fail(null, 'canceled', run.runId))) return null;
  await store.giveBackFullRender(claimed.checkId);
  return claimed;
}

/** The reaper's cutoff: a heartbeat before it is REAP_AFTER_S old. */
export const reapCutoff = (now: number): string => iso(now - REAP_AFTER_S * 1000);

/** R1: the reaper's cutoff for a deferred check: a resume time before it is RESUME_GRACE_S past. */
export const unresumedCutoff = (now: number): string => iso(now - RESUME_GRACE_S * 1000);

/**
 * R1 gap 2b: each deferred check whose continuation has not resumed it RESUME_GRACE_S after its
 * resume time, failed `not_resumed` through `fail_check`, which also releases its posted batches;
 * `stalled` while the database does not list the word (AWAITING_MIGRATION). It is failed, not ended
 * partial: ending it partial is the build and the final persist, which a continuation's last run
 * does and a ten-minute cron step does not.
 *
 * The ids are read first, then each is failed. `fail_check` also moves a queued or a running check,
 * so a continuation that resumes the check between the two, already RESUME_GRACE_S late, still sees
 * it failed: its run then finds the check gone at its claim, or, had it claimed first, meets a
 * failed check as a run the stalled reaper failed does. A check that ended another way in between
 * is left out (`fail_check` answers false).
 */
async function reapUnresumed(
  store: Pick<PipelineStore, 'unresumed' | 'fail' | 'siteOf' | 'giveBackFullRender'>,
  now: number,
): Promise<ReapedCheck[]> {
  const reaped: ReapedCheck[] = [];
  for (const checkId of await store.unresumed(unresumedCutoff(now))) {
    const out = await failCheck(store, checkId, 'not_resumed', 'stalled');
    if (!out.failed) continue;
    reaped.push({
      checkId,
      siteId: out.siteId,
      reason: out.as === 'stalled' ? 'stalled' : 'not_resumed',
    });
  }
  return reaped;
}

/**
 * The reaper's work (inngest/check-reaper.ts): the deferred checks that did not resume, then the
 * queued and running checks that stopped moving (`reap_stalled_checks`), at one reading of the clock.
 */
export async function reapStalled(
  store: Pick<PipelineStore, 'reap' | 'unresumed' | 'fail' | 'siteOf' | 'giveBackFullRender'>,
  now: () => number,
): Promise<ReapedCheck[]> {
  const at = now();
  // A not-resumed check's full render goes back through failCheck, as any failed check's.
  const unresumed = await reapUnresumed(store, at);
  const reaped = await store.reap(reapCutoff(at));
  // Row 17: each reaped check's full render back, as any failed check's.
  for (const r of reaped) await store.giveBackFullRender(r.checkId);
  return [...unresumed, ...reaped];
}
