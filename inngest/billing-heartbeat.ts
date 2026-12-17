/**
 * `crawlmouse.billing.job-heartbeat` (S-04): once an hour, at :45, reads the billing jobs' summaries
 * (`billing.job.summary`, billing-job-report.ts) and alerts for each job whose latest slot, at least
 * HEARTBEAT_GRACE_MS old, has no run. The jobs it checks are the ones the serve route registers
 * (apps/web/lib/billing/inngest-functions.ts).
 *
 * Steps: `check` reads the time and the summaries of the last HEARTBEAT_LOOKBACK_MS and answers the
 * missed slots; then `alert-missed-<job>` per missed job. A `check` that fails past its retries is
 * alerted as the heartbeat's own exception (`alert-error`), and the run then ends failed.
 *
 * What this does not see: a run of Inngest's that registers no function at all, this one included.
 */
import { inngest } from './client';
import {
  missedSlots,
  type BillingJobAlert,
  type HourlySchedule,
  type MissedSlot,
} from './billing-job-report';
import { PAST_DUE_SWEEP_FN_ID } from './past-due-sweep';
import { TRIAL_CLOCK_FN_ID } from './trial-clock';

export const BILLING_HEARTBEAT_FN_ID = 'crawlmouse.billing.job-heartbeat';

/** The jobs' schedules, as their cron literals write them (billing-heartbeat.test.ts holds them equal). */
export const PAST_DUE_SWEEP_SCHEDULE: HourlySchedule = { job: PAST_DUE_SWEEP_FN_ID, minute: 0 };
export const TRIAL_CLOCK_SCHEDULE: HourlySchedule = { job: TRIAL_CLOCK_FN_ID, minute: 20 };

/** How long after its slot a job's run has to record its summary before it counts as missed. */
export const HEARTBEAT_GRACE_MS = 15 * 60_000;
/** How far back the summaries are read: the slot checked, and the run before it for `lastRunAt`. */
export const HEARTBEAT_LOOKBACK_MS = 3 * 3_600_000;

export interface HeartbeatWork {
  /** The time now, in ms since the epoch. */
  now(): number;
  /** The summaries' job and time, recorded since `since`. */
  history(since: Date): Promise<{ job: string; at: string }[]>;
  /** Raises the alert. Throws when it was not sent. */
  alert(alert: BillingJobAlert): Promise<void>;
}

export interface HeartbeatCheck {
  at: string;
  missed: MissedSlot[];
}

/** The latest slot of each job at least HEARTBEAT_GRACE_MS before `now` that has no run. */
export function heartbeatCheck(
  jobs: readonly HourlySchedule[],
  runs: readonly { job: string; at: string }[],
  now: Date,
): MissedSlot[] {
  const to = new Date(now.getTime() - HEARTBEAT_GRACE_MS);
  return missedSlots(jobs, runs, new Date(to.getTime() - 3_600_000), to);
}

export function createBillingHeartbeatFn(
  jobs: readonly HourlySchedule[],
  work: () => HeartbeatWork,
) {
  return inngest.createFunction(
    { id: BILLING_HEARTBEAT_FN_ID, concurrency: { limit: 1 } },
    // After both jobs' slots (:00, :20) and their grace.
    { cron: '45 * * * *' },
    async ({ step }) => {
      let check: HeartbeatCheck;
      try {
        check = await step.run('check', async (): Promise<HeartbeatCheck> => {
          const w = work();
          const now = new Date(w.now());
          const runs = await w.history(new Date(now.getTime() - HEARTBEAT_LOOKBACK_MS));
          return { at: now.toISOString(), missed: heartbeatCheck(jobs, runs, now) };
        });
      } catch (error) {
        await step.run('alert-error', () =>
          work().alert({
            job: BILLING_HEARTBEAT_FN_ID,
            kind: 'exception',
            at: new Date(work().now()).toISOString(),
            failedAccountIds: [],
            stage: 'check',
            expectedAt: null,
            lastRunAt: null,
          }),
        );
        throw error;
      }
      for (const m of check.missed) {
        await step.run(`alert-missed-${m.job}`, () =>
          work().alert({
            job: m.job,
            kind: 'missed',
            at: check.at,
            failedAccountIds: [],
            stage: null,
            expectedAt: m.expectedAt,
            lastRunAt: m.lastRunAt,
          }),
        );
      }
      return { checked: jobs.map((j) => j.job), missed: check.missed.map((m) => m.job) };
    },
  );
}
