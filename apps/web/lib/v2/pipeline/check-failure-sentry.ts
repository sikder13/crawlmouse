import { toPersistableText } from '@crawlmouse/engine';
import * as Sentry from '@sentry/nextjs';
import type { CheckFailureReport } from '../../../../../inngest/check';

/** How long the event may take to reach Sentry before the function answers Inngest. */
export const REPORT_FLUSH_MS = 2000;
/** The error's message, cut: it can carry a crawled URL, which is the user's input. */
export const MAX_MESSAGE_BYTES = 500;
const MAX_NAME_BYTES = 100;

/**
 * A check failure of the pipeline's own (inngest/check.ts REPORTED_FAILURES), as an error event
 * tagged `signal: check-failed` and the reason. Awaits a flush: a serverless function may freeze
 * once it has answered, with the event unsent, which is how a 2,000-page check's failure reached no
 * Sentry issue (note 084) and the mint route's 500s none either (note 083).
 */
export async function sentryCheckFailureReporter({
  checkId,
  runId,
  reason,
  error,
}: CheckFailureReport): Promise<void> {
  Sentry.captureMessage('check.failed', {
    level: 'error',
    tags: { signal: 'check-failed', reason },
    extra: {
      checkId,
      runId,
      error: {
        name: toPersistableText(error.name, MAX_NAME_BYTES),
        message: toPersistableText(error.message, MAX_MESSAGE_BYTES),
      },
    },
  });
  await Sentry.flush(REPORT_FLUSH_MS);
}
