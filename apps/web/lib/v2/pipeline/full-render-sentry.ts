import * as Sentry from '@sentry/nextjs';
import type { FullRenderReport } from './steps/deps';
import { REPORT_FLUSH_MS } from './check-failure-sentry';

/**
 * Row 17 (CTO note 103): a full render whose plan held pages and rendered none of them, as an error
 * event tagged `signal: full-render-nothing-rendered`, with the check and the plan's counts by
 * reason (no URL). The member's use is given back and the site page says so; this is for us. Awaits
 * a flush, as the check-failure reporter does, so a function that freezes once it answers still
 * sends it.
 */
export async function sentryFullRenderReporter({
  checkId,
  summary,
}: FullRenderReport): Promise<void> {
  Sentry.captureMessage('full_render.nothing_rendered', {
    level: 'error',
    tags: {
      signal: 'full-render-nothing-rendered',
      reason: summary.not_rendered[0]?.reason ?? 'none',
    },
    extra: { checkId, ...summary },
  });
  await Sentry.flush(REPORT_FLUSH_MS);
}
