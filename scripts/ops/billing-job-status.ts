import { pathToFileURL } from 'node:url';
import {
  HEARTBEAT_GRACE_MS,
  PAST_DUE_SWEEP_SCHEDULE,
  TRIAL_CLOCK_SCHEDULE,
} from '../../inngest/billing-heartbeat';
import { formatStatus, inngestSummaryHistory, missedSlots } from '../../inngest/billing-job-report';

/**
 * S-04: the billing jobs' run summaries of the last 48 hours, read only.
 *
 *   tsx scripts/ops/billing-job-status.ts [--hours=48]
 *
 * Prints one line per run of `crawlmouse.trial.clock` and `crawlmouse.billing.past-due-sweep`,
 * oldest first (due, processed, skipped by reason, failed by account id), then one line per hourly
 * slot that has no run. It reads the `billing.job.summary` events through Inngest's REST API with
 * INNGEST_SIGNING_KEY, and INNGEST_ENV for a branch environment. It writes and sends nothing. Exits
 * 1 when a run failed or a slot was missed. Both jobs' slots are checked: a job the deployment does
 * not register (V2_BILLING or V2_CHECKS_PUBLIC unset) shows every slot as missed.
 */

const USAGE = 'usage: billing-job-status.ts [--hours=N]';
const HOUR_MS = 3_600_000;

export function parseHours(args: readonly string[]): number {
  if (args.length === 0) return 48;
  const m = args.length === 1 ? /^--hours=(\d{1,3})$/.exec(args[0]!) : null;
  const hours = m ? Number(m[1]) : 0;
  if (hours < 1) throw new Error(USAGE);
  return hours;
}

async function main(args: readonly string[], env: NodeJS.ProcessEnv): Promise<number> {
  const hours = parseHours(args);
  const signingKey = env.INNGEST_SIGNING_KEY?.trim() ?? '';
  if (signingKey === '') throw new Error('set INNGEST_SIGNING_KEY to read the run summaries');
  const now = new Date();
  const since = new Date(now.getTime() - hours * HOUR_MS);
  const { summaries, truncated } = await inngestSummaryHistory({
    signingKey,
    env: env.INNGEST_ENV?.trim() || null,
    since,
  });
  // Slots still inside their grace are not counted missed: their run may not have reported yet.
  const missed = missedSlots(
    [PAST_DUE_SWEEP_SCHEDULE, TRIAL_CLOCK_SCHEDULE],
    summaries,
    since,
    new Date(now.getTime() - HEARTBEAT_GRACE_MS),
  );
  for (const line of formatStatus(summaries, missed, truncated)) console.log(line);
  const bad = summaries.some((s) => s.failed.count > 0 || s.error !== null) || missed.length > 0;
  return bad ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2), process.env).then(
    (code) => process.exit(code),
    (e: Error) => {
      console.error(e.message);
      process.exit(1);
    },
  );
}
