/**
 * The billing functions the Inngest serve route registers after v1's (CC-03 D9): none with
 * V2_BILLING unset, so the route's list is v1's four objects as before; set, trialLifecycleFn and
 * pastDueSweepFn over `billingClock`.
 *
 * It also gives v1's nightly `reconcileBillingFn` its v2 step (D10): `accountReconcileFromEnv` is null
 * with the flag unset, and the nightly run is then v1's step alone.
 */
import { createClient } from '@supabase/supabase-js';
import type { InngestFunction } from 'inngest';
import { setAccountReconcile } from '../../../../inngest/billing';
import {
  createBillingHeartbeatFn,
  PAST_DUE_SWEEP_SCHEDULE,
  TRIAL_CLOCK_SCHEDULE,
} from '../../../../inngest/billing-heartbeat';
import { inngestSummaryHistory } from '../../../../inngest/billing-job-report';
import { createPastDueSweepFn } from '../../../../inngest/past-due-sweep';
import { createRenewalReminderFn } from '../../../../inngest/renewal-reminder';
import { createTrialClockFn } from '../../../../inngest/trial-clock';
import { createTrialLifecycleFn } from '../../../../inngest/trial-lifecycle';
import { billingClock, supabaseDeletionState, supabaseSweepReads, type ClockDeps } from './clock';
import { productionSinks } from './effect-sinks';
import { checksPublicEnabled } from '../auth/flags';
import { billingV2Enabled } from './flags';
import { billingJobReport, reportBillingJobAlert } from './job-report';
import { mailPepper } from '../v2/mail/address-hash';
import { supabaseMailLedger } from '../v2/mail/ledger';
import type { MailDeps } from '../v2/mail/send';
import { resendTransport } from '../v2/mail/transport';
import { renewalEmailFor, renewalEmailRegistered } from '../v2/sprint-flags';
import { accountReconcileFromEnv } from './reconcile-v2';
import { renewalsDue, sendRenewalReminder, supabaseRenewalReads } from './renewal-reminder';
import { supabaseEntitlementStore } from './state-machine-apply';
import { supabaseTrialClockReads, trialClockDue } from './trial-clock';

type Env = Readonly<Record<string, string | undefined>>;

export function billingFunctions(env: Env = process.env): InngestFunction.Like[] {
  setAccountReconcile(accountReconcileFromEnv(env));
  if (!billingV2Enabled(env)) return [];
  // Built when a step runs, not when the route loads, so a missing variable cannot keep the route
  // from registering v1's functions.
  const clock = () => billingClock(clockDeps(env));
  return [createTrialLifecycleFn(clock), createPastDueSweepFn(clock, billingJobReport)];
}

/**
 * S-04's heartbeat over the hourly billing jobs the route registers: the past-due sweep with
 * V2_BILLING=1, the trial clock with V2_CHECKS_PUBLIC=1. None when neither is registered. The
 * summaries are read through Inngest's REST API with INNGEST_SIGNING_KEY (and INNGEST_ENV on a
 * branch environment), when the heartbeat runs.
 */
export function billingHeartbeatFunctions(env: Env = process.env): InngestFunction.Like[] {
  const jobs = [
    ...(billingV2Enabled(env) ? [PAST_DUE_SWEEP_SCHEDULE] : []),
    ...(checksPublicEnabled(env) ? [TRIAL_CLOCK_SCHEDULE] : []),
  ];
  if (jobs.length === 0) return [];
  return [
    createBillingHeartbeatFn(jobs, () => ({
      now: Date.now,
      history: async (since) =>
        (
          await inngestSummaryHistory({
            signingKey: env.INNGEST_SIGNING_KEY ?? '',
            env: env.INNGEST_ENV ?? null,
            since,
          })
        ).summaries,
      alert: reportBillingJobAlert,
    })),
  ];
}

/**
 * `crawlmouse.trial.clock`, registered by the serve route with V2_CHECKS_PUBLIC=1: a no-card trial
 * gets its reminder and its end whether or not V2_BILLING is on.
 */
export function trialClockFunctions(env: Env = process.env): InngestFunction.Like[] {
  return [
    createTrialClockFn(() => {
      const sb = serviceClient(env);
      const clock = billingClock(clockDeps(env, sb));
      const reads = supabaseTrialClockReads(sb);
      return {
        now: clock.now,
        due: (at, limit) => trialClockDue(reads, at, limit),
        remind: clock.remind,
        expire: clock.expire,
        dispatch: clock.dispatch,
      };
    }, billingJobReport),
  ];
}

/**
 * `crawlmouse.billing.renewal-reminder`, with V2_YEARLY_RENEWAL_EMAIL set; none with it unset. Set to
 * `preview`, it is registered and sends only to the owners V2_SPRINT_PREVIEW_USERS lists.
 */
export function renewalReminderFunctions(env: Env = process.env): InngestFunction.Like[] {
  if (!renewalEmailRegistered(env)) return [];
  return [
    createRenewalReminderFn(() => {
      const sb = serviceClient(env);
      const reads = supabaseRenewalReads(sb);
      const mail: MailDeps = {
        ledger: supabaseMailLedger(sb),
        transport: resendTransport(env.RESEND_API_KEY),
        pepper: mailPepper(env),
        now: () => new Date(),
        log: (event, fields) => console.warn(JSON.stringify({ event, ...fields })),
      };
      return {
        now: Date.now,
        due: (at, limit) => renewalsDue(reads, at, limit),
        send: (id, at) =>
          sendRenewalReminder(
            { reads, mail, allowed: (userId) => renewalEmailFor(userId, env) },
            id,
            at,
          ),
      };
    }),
  ];
}

const serviceClient = (env: Env) =>
  createClient(env.NEXT_PUBLIC_SUPABASE_URL ?? '', env.SUPABASE_SERVICE_ROLE_KEY ?? '', {
    auth: { persistSession: false },
  });

/** The clock's dependencies from the environment, through the service-role client. */
function clockDeps(env: Env, sb = serviceClient(env)): ClockDeps {
  return {
    store: supabaseEntitlementStore(sb),
    reads: supabaseSweepReads(sb),
    deletion: supabaseDeletionState(sb),
    sinks: productionSinks(),
    now: Date.now,
  };
}
