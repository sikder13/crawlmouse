/**
 * The functions the Inngest serve route registers (D3): v1's four, in today's order; and checkFn, its
 * cancel handler, the replay of a failed save (issue #492), the reaper, the daily expiry (CC-22b D8)
 * and the research ledger's writer and six-hourly backfill (CC-41 D4) only when V2_PIPELINE=1 in the
 * environment the route module loads with. CC-03's two billing functions follow, only when
 * V2_BILLING=1, then CC-27b's three deletion functions, the mail functions (CC-28's four, CC-31's
 * three and CC-29's deletion of Agency Plus requests: lib/v2/mail/functions.ts) and CC-31's client
 * report schedules, only when V2_CHECKS_PUBLIC=1. CC-28's scheduler tick, alert and summary
 * functions are registered only when both V2_PIPELINE=1 and V2_CHECKS_PUBLIC=1, and issue #641's three
 * monitoring looks when V2_MONITORING_ENGINE is set (`1` or `preview`) as well, and issue #659's
 * webhook retries when V2_WEBHOOKS_AND_DEPLOY_HOOKS is, in the same way. CC-33's three founder
 * functions (with their failure handlers) come last, when either V2_BILLING=1 or V2_CHECKS_PUBLIC=1,
 * and its sign-in canary when SIGNIN_CANARY_TO is one plain address, whatever the flags. Issue #703's
 * five incident functions follow them, with both pipeline flags and only when V2_MONITORING_ENGINE and
 * V2_INCIDENT_ALERTS are both set (`1` or `preview`). With the
 * flags and SIGNIN_CANARY_TO unset the list is v1's four objects, unchanged (functions.test.ts).
 *
 * What each function is built from (correctness 1): the reaper, the cancel handler and checkFn's
 * onFailure take the pipeline store and nothing else; the expiry takes its own stores and the
 * evidence bucket (`wiring.expiry`); a check's steps are `checkStepsFromEnv`'s, over
 * `stepDeps`, whose worker client is built when a batch step asks for it. A worker variable that does
 * not make a client fails the checks that reach a batch step (`worker_unavailable`); the store-only
 * handlers never build one.
 */
import { randomBytes } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { InngestFunction } from 'inngest';
import {
  capsFromEnv,
  clientFromEnv,
  inFlightFromEnv,
  safeFetch,
  type DailyBudget,
} from '@crawlmouse/engine/v2/pipeline';
import { auditFn } from '../../../../../inngest/audit';
import {
  cleanupExpiredAuditsFn,
  reconcileBillingFn,
  reconcileBillingManualFn,
} from '../../../../../inngest/billing';
import {
  createCheckCancelledFn,
  createCheckFn,
  type CheckSteps,
} from '../../../../../inngest/check';
import { createExpireAnonymousChecksFn } from '../../../../../inngest/check-expiry';
import { createCheckReaperFn } from '../../../../../inngest/check-reaper';
import { createCheckReplayFn } from '../../../../../inngest/check-replay';
import { createLedgerBackfillFn, createLedgerWriteFn } from '../../../../../inngest/ledger';
import { checksPublicEnabled, pipelineEnabled } from '../../auth/flags';
import {
  billingFunctions,
  billingHeartbeatFunctions,
  renewalReminderFunctions,
  trialClockFunctions,
} from '../../billing/inngest-functions';
import { deletionFunctions } from '../account/deletion-ports';
import { scheduleFunctions } from '../monitor/schedule';
import { mailFunctions } from '../mail/functions';
import { reportScheduleFunctions } from '../agency/schedules-wiring';
import { workerClientFromEnv } from '../../worker-client/client';
import { createFullRenderFn } from '../../../../../inngest/full-render';
import {
  incidentFunctions,
  lookFunctions,
  monitorFunctions,
  webhookFunctions,
} from '../monitor/functions';
import { competitorFunctions } from '../competitors/functions';
import { sentinelFunctions } from '../monitor/sentinel-functions';
import { opsFunctions } from '../ops/functions';
import { ledgerWorkFromEnv } from '../ledger/functions';
import { putLedgerDraft } from '../ledger/store';
import { sentryCheckFailureReporter } from './check-failure-sentry';
import { sentryFullRenderReporter } from './full-render-sentry';
import { CRAWL_USER_AGENT } from './discover';
import { supabaseEvidenceStore } from './evidence';
import { expireUnkept, purgeRemoved, settleKept, type ExpireDeps } from './expire';
import { supabaseExpireStore } from './expire-store';
import { supabaseKeepStore } from './keep-store';
import { supabasePersistDb } from './persist';
import {
  checkSteps,
  failCancelled,
  failCheck,
  failReplay,
  fullRenderSteps,
  NO_DAILY_BUDGET,
  reapStalled,
  recordFullRenderFailure,
  replaySteps,
  type StepDeps,
} from './steps';
import { supabaseRenderBudget } from './render-budget';
import { supabasePipelineStore, type PipelineStore } from './store';

type Env = Readonly<Record<string, string | undefined>>;

/** The stores a check's steps read and write. */
export type StepStores = Pick<StepDeps, 'store' | 'evidence' | 'persistDb' | 'ledger'> & {
  /** The durable daily render budget, per check. */
  renderBudget?: (checkId: string) => DailyBudget;
};

/** Where the functions get their stores. Production's go through the service-role client. */
export interface Wiring {
  /** The pipeline store alone: what the reaper, the cancel handler and onFailure use. */
  store(env: Env): PipelineStore;
  /** The three stores a check's steps use. */
  stores(env: Env): StepStores;
  /** What the daily expiry reads, deletes and moves with. */
  expiry(env: Env): ExpireDeps;
}

const serviceClient = (env: Env): SupabaseClient =>
  createClient(env.NEXT_PUBLIC_SUPABASE_URL ?? '', env.SUPABASE_SERVICE_ROLE_KEY ?? '', {
    auth: { persistSession: false },
  });

export const SERVICE_WIRING: Wiring = {
  store: (env) => supabasePipelineStore(serviceClient(env)),
  stores: (env) => {
    const sb = serviceClient(env);
    return {
      store: supabasePipelineStore(sb),
      evidence: supabaseEvidenceStore(sb),
      persistDb: supabasePersistDb(sb),
      ledger: { put: (checkId, draft) => putLedgerDraft(sb, checkId, draft) },
      renderBudget: (checkId) => supabaseRenderBudget(sb, checkId),
    };
  },
  expiry: (env) => {
    const sb = serviceClient(env);
    const evidence = supabaseEvidenceStore(sb);
    return {
      store: supabaseExpireStore(sb),
      evidence,
      keep: {
        store: supabaseKeepStore(sb),
        evidence,
        report: (signal, extra) =>
          console.warn(JSON.stringify({ event: `expiry.${signal}`, ...extra })),
      },
      now: Date.now,
    };
  },
};

export function inngestFunctions(
  env: Env = process.env,
  wiring: Wiring = SERVICE_WIRING,
): InngestFunction.Like[] {
  const v1 = [auditFn, reconcileBillingFn, reconcileBillingManualFn, cleanupExpiredAuditsFn];
  // CC-03's trial and past-due functions, with V2_BILLING=1 only; none, and the nightly reconcile
  // left as v1's step, with it unset (lib/billing/inngest-functions.ts).
  const billing = billingFunctions(env);
  // The no-card trial's reminder and end, with V2_CHECKS_PUBLIC=1 whether or not billing is on.
  const trialClock = checksPublicEnabled(env) ? trialClockFunctions(env) : [];
  // S-04's heartbeat over those two hourly jobs, when either is registered.
  const heartbeat = billingHeartbeatFunctions(env);
  // CC-27b's deletion functions, with V2_CHECKS_PUBLIC=1 only (lib/v2/account/deletion-ports.ts).
  const deletion = checksPublicEnabled(env) ? deletionFunctions(env) : [];
  // The mail functions, the check_finished listener and CC-29's contact purge, with
  // V2_CHECKS_PUBLIC=1 only (lib/v2/mail/functions.ts).
  const mail = checksPublicEnabled(env) ? mailFunctions(env) : [];
  // CC-31's client report schedules, with V2_CHECKS_PUBLIC=1 only (lib/v2/agency/schedules-wiring.ts).
  const reports = checksPublicEnabled(env) ? reportScheduleFunctions(env) : [];
  // CC-33's founder notices, with V2_BILLING=1 or V2_CHECKS_PUBLIC=1, and its sign-in canary on
  // SIGNIN_CANARY_TO alone (lib/v2/ops/functions.ts).
  const ops = opsFunctions(env);
  // The yearly renewal reminder, with V2_YEARLY_RENEWAL_EMAIL set (lib/v2/sprint-flags.ts).
  const renewal = renewalReminderFunctions(env);
  if (!pipelineEnabled(env))
    return [
      ...v1,
      ...billing,
      ...trialClock,
      ...heartbeat,
      ...deletion,
      ...mail,
      ...reports,
      ...ops,
      ...renewal,
    ];
  // Built when a function runs, not when the route loads, so a missing variable cannot keep the
  // route from registering v1's functions.
  return [
    ...v1,
    createCheckFn(
      () => checkStepsFromEnv(env, wiring.stores(env)),
      (checkId, reason) => failCheck(wiring.store(env), checkId, reason),
      env,
      sentryCheckFailureReporter,
    ),
    createCheckCancelledFn((run) => failCancelled(wiring.store(env), run)),
    // Row 17: a check's full render, which the check function asks for and waits on.
    createFullRenderFn(
      () => fullRenderSteps(stepDeps(env, wiring.stores(env))),
      (event) => wiring.store(env).giveBackFullRender(event.checkId),
      // CTO note 116: a failed full render is recorded for the check and reported, not dropped.
      (event, error) => recordFullRenderFailure(stepDeps(env, wiring.stores(env)), event, error),
    ),
    // Issue #492: a check whose save failed, saved again from its stored built file.
    createCheckReplayFn(
      () => replaySteps(stepDeps(env, wiring.stores(env))),
      (checkId) => failReplay(wiring.stores(env), checkId),
    ),
    createCheckReaperFn(() => reapStalled(wiring.store(env), Date.now)),
    createExpireAnonymousChecksFn({
      expireUnkept: () => expireUnkept(wiring.expiry(env)),
      settleKept: () => settleKept(wiring.expiry(env)),
      purgeRemoved: () => purgeRemoved(wiring.expiry(env)),
    }),
    // CC-41 D4: the research ledger's writer, after each check, and its six-hourly backfill.
    createLedgerWriteFn(() => ledgerWorkFromEnv(env)),
    createLedgerBackfillFn(() => ledgerWorkFromEnv(env)),
    ...billing,
    ...trialClock,
    ...heartbeat,
    ...deletion,
    ...mail,
    // CC-28's scheduler tick, with V2_CHECKS_PUBLIC=1 as well (lib/v2/monitor/schedule.ts).
    ...(checksPublicEnabled(env) ? scheduleFunctions(env) : []),
    // CC-28's alerts and weekly summary, with V2_CHECKS_PUBLIC=1 as well (lib/v2/monitor/functions.ts).
    ...(checksPublicEnabled(env) ? monitorFunctions(env) : []),
    // Row 18's competitor audits, with V2_CHECKS_PUBLIC=1 as well (lib/v2/competitors/functions.ts).
    ...(checksPublicEnabled(env) ? competitorFunctions(env) : []),
    // Row 23's daily sentinel, its hourly tick and its per-site watch, with V2_CHECKS_PUBLIC=1 as
    // well (lib/v2/monitor/sentinel-functions.ts).
    ...(checksPublicEnabled(env) ? sentinelFunctions(env) : []),
    // Issue #641's monitoring looks, with V2_CHECKS_PUBLIC=1 and V2_MONITORING_ENGINE on or in
    // preview as well (lib/v2/monitor/functions.ts).
    ...(checksPublicEnabled(env) ? lookFunctions(env) : []),
    // Issue #659's outgoing webhook retries, with V2_CHECKS_PUBLIC=1 and V2_WEBHOOKS_AND_DEPLOY_HOOKS on
    // or in preview as well (lib/v2/monitor/functions.ts).
    ...(checksPublicEnabled(env) ? webhookFunctions(env) : []),
    ...reports,
    ...ops,
    ...renewal,
    // Issue #703's incident functions, with V2_CHECKS_PUBLIC=1 and both incident switches on or in
    // preview as well (lib/v2/monitor/functions.ts).
    ...(checksPublicEnabled(env) ? incidentFunctions(env) : []),
  ];
}

/** A check's step bodies as checkFn runs them in production: checkSteps over stepDeps. */
export function checkStepsFromEnv(env: Env, stores: StepStores): CheckSteps {
  return checkSteps(stepDeps(env, stores));
}

/**
 * The step bodies' dependencies as production wires them, over `stores`: the worker client built
 * from the environment when a batch step asks for it, discovery through the engine's `safeFetch`
 * (the SSRF guard, §5), and rendering with the daily budget the stores carry, or else one that refuses.
 */
export function stepDeps(env: Env, stores: StepStores): StepDeps {
  return {
    store: stores.store,
    evidence: stores.evidence,
    persistDb: stores.persistDb,
    ledger: stores.ledger,
    worker: () => workerClientFromEnv(env),
    now: Date.now,
    // 32 characters of [A-Za-z0-9_-], which the worker's nonce rule takes.
    nonce: () => randomBytes(24).toString('base64url'),
    env,
    render: {
      client: clientFromEnv(env),
      caps: capsFromEnv(env),
      daily: NO_DAILY_BUDGET,
      dailyFor: stores.renderBudget,
      inFlight: inFlightFromEnv(env),
    },
    discover: { fetch: safeFetch, userAgent: CRAWL_USER_AGENT, now: Date.now },
    reportFullRender: sentryFullRenderReporter,
  };
}
