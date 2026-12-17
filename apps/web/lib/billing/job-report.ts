/**
 * S-04: the billing jobs' report as production wires it. A summary is logged and recorded as the
 * event `billing.job.summary` (inngest/billing-job-report.ts). An alert, for a failed account, an
 * exception or a missed run, is Sentry's `signal: billing-job-failed`, tagged with the job and the
 * alert's kind, with the failed account ids as an extra and no address. The owner is paged by the
 * Sentry alert rule on that signal (docs/ops/sentry-alerts.md).
 */
import * as Sentry from '@sentry/nextjs';
import {
  recordBillingJobSummary,
  type BillingJobAlert,
  type BillingJobReport,
} from '../../../../inngest/billing-job-report';

const FLUSH_MS = 2000;

export const BILLING_JOB_SIGNAL = 'billing-job-failed';

/**
 * Raises the alert and flushes it before the step ends, since the function's process may not
 * outlive it. It is also logged, so it is seen when Sentry has no DSN. Throws when Sentry did not
 * flush in time, so the alert's step is retried.
 */
export async function reportBillingJobAlert(alert: BillingJobAlert): Promise<void> {
  Sentry.captureMessage(`billing job ${alert.kind}: ${alert.job}`, {
    level: 'error',
    tags: { signal: 'billing-job-failed', 'billing.job': alert.job, 'billing.alert': alert.kind },
    fingerprint: [BILLING_JOB_SIGNAL, alert.job, alert.kind],
    extra: {
      at: alert.at,
      failedAccountIds: alert.failedAccountIds,
      stage: alert.stage,
      expectedAt: alert.expectedAt,
      lastRunAt: alert.lastRunAt,
    },
  });
  console.error(JSON.stringify({ event: 'billing.job.alert', ...alert }));
  if (!Sentry.getClient()?.getDsn()) return;
  if (!(await Sentry.flush(FLUSH_MS)))
    throw new Error('the billing job alert was not flushed in time');
}

export function billingJobReport(): BillingJobReport {
  return { record: recordBillingJobSummary, alert: reportBillingJobAlert };
}
