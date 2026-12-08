import * as Sentry from '@sentry/nextjs';
import type { FullRenderReport } from './steps/deps';
import { REPORT_FLUSH_MS } from './check-failure-sentry';

/**
 * Row 17 (CTO note 103): a full render whose plan held pages and rendered none of them, or (note
 * 116) whose function failed, as an error event tagged `signal: full-render-nothing-rendered`, with
 * the check, the plan's counts by reason (no URL), and the error a failed one failed on. The member's use is given back and the site page says so; this is for us. Awaits
 * a flush, as the check-failure reporter does, so a function that freezes once it answers still
 * sends it.
 */
export async function sentryFullRenderReporter({
  checkId,
  summary,
  error,
}: FullRenderReport): Promise<void> {
  // CTO note 116: a full render whose function failed rendered nothing for the check either; it is
  // the same signal, named by its message and the `failed` tag, with the error it failed on.
  Sentry.captureMessage(summary.failed ? 'full_render.failed' : 'full_render.nothing_rendered', {
    level: 'error',
    tags: {
      signal: 'full-render-nothing-rendered',
      reason: summary.not_rendered[0]?.reason ?? 'none',
      failed: summary.failed ? 'true' : 'false',
    },
    extra: { checkId, ...summary, ...(error === undefined ? {} : { error }) },
  });
  await Sentry.flush(REPORT_FLUSH_MS);
}
