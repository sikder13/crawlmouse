import * as Sentry from '@sentry/nextjs';
import type { InngestFailureReport } from '../../../inngest/failure-reporting';

/** How long the event may take to reach Sentry before the function answers Inngest. */
export const REPORT_FLUSH_MS = 2000;

/**
 * A step or run that failed its final attempt (inngest/failure-reporting.ts), as an error event
 * tagged `signal: inngest-failed`, the function id and the run id (S-02). The issue is grouped by
 * function and step, so a step that fails on every run is one issue, not one per run. Awaits a
 * flush: a serverless function may freeze once it has answered, with the event unsent.
 */
export async function sentryInngestFailureReporter({
  functionId,
  runId,
  step,
  attempt,
  error,
}: InngestFailureReport): Promise<void> {
  const where = step === null ? functionId : `${functionId} › ${step.id}`;
  Sentry.captureMessage(`inngest.failed: ${where}`, {
    level: 'error',
    tags: {
      signal: 'inngest-failed',
      'inngest.function_id': functionId,
      'inngest.run_id': runId,
      ...(step === null ? {} : { 'inngest.step': step.id }),
    },
    fingerprint: ['inngest-failed', functionId, step?.id ?? '(run)'],
    extra: { functionId, runId, step, attempt, error },
  });
  await Sentry.flush(REPORT_FLUSH_MS);
}
