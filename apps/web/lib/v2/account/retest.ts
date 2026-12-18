/**
 * S-14: POST /api/fixes/[id]/retest, once membership is established.
 *
 * A retest marks the fix done when it can be (open, reopened or unable to verify; a fix already
 * marked done or verified keeps its state) and queues a `fix_recheck` of the site, which shares the
 * site's daily re-check cap, exactly as Mark done does. The re-check runs the same detectors on the
 * site again and the lifecycle moves the fix to verified, reopened or unable to verify. Nothing new
 * is stored.
 *
 * Free holds 1 proof per site (`GATES.free.fixProofs`): once another fix of the site holds a
 * standing proof, a Free retest of a different fix is refused 402 before anything is marked,
 * queued or sent. Pro and Agency are not limited.
 *
 * `retest_requested {finding_type, scheduled, plan}` is sent once, when the retest starts: its
 * re-check was queued now or joined the one this 2-minute bucket already queued. A retest whose
 * re-check was not queued, and a refused one, sends no `retest_requested`.
 *
 * As Mark done does, `fix_marked_done {type}` is sent for the call that marked the fix, and
 * `check_started` when its re-check created a check. A refused retest sends neither.
 */
import { GATES } from '../../entitlement-v2';
import { checkStarted } from './events';
import type { FixDeps, FixCaller } from './fixes';
import { reach, visible } from './fixes';
import type { RecheckOutcome, RequestRecheck } from './recheck';
import { notFound, refuse, refuseTo, type RequestBody } from './route';
import { provenNow } from '../view/fix-proof-card-limit';

export const PROOF_LIMIT_GATE = 'fixProofs';

export interface RetestDeps extends FixDeps {
  requestRecheck: RequestRecheck;
}

const MARKABLE = new Set(['open', 'reopened', 'unable_to_verify']);

export async function retest(
  deps: RetestDeps,
  caller: FixCaller,
  kind: RequestBody['kind'],
): Promise<Response> {
  const r = await reach(deps, caller);
  if (r === null) return notFound();
  const back = `/sites/${r.site.id}`;
  if (!(await visible(deps, r)))
    return refuseTo(kind, back, 402, 'upgrade_required', { gate: 'fixesVisible' });

  const site = await deps.store.siteFixes(r.site.id);
  const tier = r.entitlement.tier;
  const allowed = GATES[tier].fixProofs;
  if (allowed !== 'all') {
    const proven = provenNow(site.fixes, site.events, r.site.id);
    if (proven.length >= allowed && !proven.includes(r.fix.id)) {
      return refuse(402, 'upgrade_required', { gate: PROOF_LIMIT_GATE });
    }
  }

  let marked = false;
  if (MARKABLE.has(r.fix.status)) {
    const m = await deps.store.markDone(r.fix.id, r.seatId);
    if (m.outcome === 'not_found' || m.outcome === 'removed') return notFound();
    marked = m.outcome === 'marked';
  }
  const who = { accountId: r.site.account_id, userId: caller.userId };
  if (marked) await deps.capture('fix_marked_done', who, { type: r.fix.type });

  const outcome: RecheckOutcome = await deps.requestRecheck({
    siteId: r.site.id,
    trigger: 'fix_recheck',
    cap: r.entitlement.gates.manualChecksPerSiteDay,
    requestedByUserId: caller.userId,
  });
  if (outcome.queued && outcome.created) {
    await deps.capture('check_started', who, checkStarted('fix_recheck', outcome.checkId));
  }
  const started = outcome.queued;
  if (started) {
    await deps.capture('retest_requested', who, {
      finding_type: r.fix.type,
      scheduled: false,
      plan: tier,
    });
  }
  return Response.json({
    status: started ? 'retest_started' : 'retest_not_started',
    marked,
    recheck: outcome,
  });
}
