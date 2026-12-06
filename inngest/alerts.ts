/**
 * `crawlmouse.alert.dispatch` (CC-28 D5): on `check.finished`, the check's alerts. One step plans
 * (whether the check can alert, and on which channels), then one step per channel sends and records
 * it. A step returns a small answer only; each channel step reads the check again, so no change list
 * crosses a step boundary.
 *
 * The work is injected (apps/web/lib/v2/monitor/alerts.ts): this package does not import the app. A
 * send worth retrying throws, so its step is retried. The email step sends to every seat before it
 * throws, so each run moves every seat one ledger attempt on (`sendEach`), and the send ledger and
 * the Slack ledger make a retry skip what already went. A channel step that fails every retry is
 * caught here, so the other channel's step still runs; the run then ends failed, without a retry
 * (`NonRetriableError`), naming the channels that failed.
 *
 * Owner rule R4: when the plan names changes to confirm (crawler access, increment 1), the run sleeps
 * CONFIRM_DELAY_MS and reads the site again (`confirm-1`, polled on the sentinel look's schedule).
 * What that read left unread is read once more after the same sleep (`confirm-2`). Every channel step
 * is then given the same reads, and the app decides from them what is sent, held or marked
 * (apps/web/lib/v2/monitor/confirm.ts). A read that cannot be posted, fails or never finishes counts
 * each of its changes unread.
 */
import { NonRetriableError } from 'inngest';
import { ALERT_CONFIRM_DELAY_MS } from '@crawlmouse/types/v2';
import { inngest } from './client';
import { sized } from './check';
import type { CheckFinished } from './check-events';
import { planSafeLimit } from './concurrency';
import { LOOK_POLLS_S } from './sentinel';

export const ALERT_FN_ID = 'crawlmouse.alert.dispatch';
/**
 * Five runs of a channel step: a seat's three ledger attempts, the run whose claim answers
 * `exhausted` and records the channel failed, and one for a claim left busy by a dead worker. Every
 * seat advances one attempt per run, so the count does not depend on the number of seats
 * (apps/web/lib/v2/monitor/alerts.test.ts, "gives every seat its three attempts…").
 */
export const ALERT_RETRIES = 4;

/** How long after the plan the second read is taken, and again before a third (note 040). */
export const CONFIRM_DELAY_MS = ALERT_CONFIRM_DELAY_MS;

type Env = Readonly<Record<string, string | undefined>>;

export type AlertChannel = 'email' | 'slack';

export type AlertPlanAnswer =
  | { skip: string }
  | { fired: number; channels: AlertChannel[]; confirm?: string[] };
export type AlertChannelAnswer = { status: string; reason?: string | null };

export type AlertReading = 'agree' | 'disagree' | 'unread';
export type AlertReads = {
  first: Record<string, AlertReading>;
  firstAt: string | null;
  second: Record<string, AlertReading> | null;
  secondAt: string | null;
} | null;

export interface AlertWork {
  plan(checkId: string): Promise<AlertPlanAnswer>;
  /** Posts read `n` of the check's pages; `unread` when it cannot be taken. */
  post?(checkId: string, n: number): Promise<{ unread: string } | { batchId: string }>;
  /** The posted read's answer for each change named. */
  read?(
    checkId: string,
    batchId: string,
    changeIds: readonly string[],
  ): Promise<
    | { status: 'running' | 'failed' }
    | { status: 'done'; readings: Record<string, AlertReading>; at: string }
  >;
  deliver(checkId: string, channel: AlertChannel, reads: AlertReads): Promise<AlertChannelAnswer>;
}

export function createAlertFn(work: AlertWork, env: Env = process.env) {
  return inngest.createFunction(
    {
      id: ALERT_FN_ID,
      retries: ALERT_RETRIES,
      concurrency: { limit: planSafeLimit(env.INNGEST_ALERT_CONCURRENCY, 1) },
    },
    { event: 'check.finished' },
    async ({ event, step }) => {
      const { checkId } = event.data as CheckFinished;
      const plan = await step.run('plan', async () => sized('plan', await work.plan(checkId)));
      if ('skip' in plan) return plan;

      /** Read `n` of `ids`: each change's reading and when, or all unread with no time. */
      const readAt = async (
        n: number,
        ids: readonly string[],
      ): Promise<{ readings: Record<string, AlertReading>; at: string | null }> => {
        const unread = {
          readings: Object.fromEntries(ids.map((id) => [id, 'unread' as const])),
          at: null,
        };
        const posted = await step.run(`confirm-${n}`, async () =>
          sized(`confirm-${n}`, work.post ? await work.post(checkId, n) : { unread: 'no_read' }),
        );
        if ('unread' in posted || !work.read) return unread;
        for (let p = 1; p <= LOOK_POLLS_S.length; p++) {
          await step.sleep(`confirm-poll-${n}-${p}`, LOOK_POLLS_S[p - 1]! * 1000);
          const answer = await step.run(`confirm-result-${n}-${p}`, async () =>
            sized(`confirm-result-${n}-${p}`, await work.read!(checkId, posted.batchId, ids)),
          );
          if (answer.status === 'done') return { readings: answer.readings, at: answer.at };
          if (answer.status === 'failed') return unread;
        }
        return unread;
      };

      let reads: AlertReads = null;
      const confirm = plan.confirm ?? [];
      if (confirm.length > 0) {
        await step.sleep('confirm-wait', CONFIRM_DELAY_MS);
        const first = await readAt(1, confirm);
        const left = confirm.filter((id) => first.readings[id] === 'unread');
        let second: Awaited<ReturnType<typeof readAt>> | null = null;
        if (left.length > 0) {
          await step.sleep('confirm-again', CONFIRM_DELAY_MS);
          second = await readAt(2, left);
        }
        reads = {
          first: first.readings,
          firstAt: first.at,
          second: second?.readings ?? null,
          secondAt: second?.at ?? null,
        };
      }

      const sent: Partial<Record<AlertChannel, AlertChannelAnswer>> = {};
      const failed: AlertChannel[] = [];
      for (const channel of plan.channels) {
        try {
          sent[channel] = await step.run(channel, async () =>
            sized(channel, await work.deliver(checkId, channel, reads)),
          );
        } catch {
          // The step failed its last retry. Its error stays in that step's history; the run's
          // own error names the channel only.
          failed.push(channel);
        }
      }
      if (failed.length > 0) {
        throw new NonRetriableError(`alert channels failed: ${failed.join(', ')}`);
      }
      return { fired: plan.fired, sent };
    },
  );
}
