/**
 * renewalReminderFn, `crawlmouse.billing.renewal-reminder`: once a day, emails the owner of each
 * yearly subscription that renews in 30 days (lib/billing/renewal-reminder.ts decides which). The
 * serve route registers it only with V2_YEARLY_RENEWAL_EMAIL set.
 *
 * Steps: `now` reads the time once; `due` lists at most RENEWAL_REMINDER_LIMIT subscriptions whose
 * reminder has not gone; then `send-<subscription>` reads that subscription again and sends. The
 * mail ledger's key names the subscription and the period's end, so a period gets one reminder
 * however often a step or a run repeats. A send that still fails after Inngest's retries does not
 * hold up the others; the run then ends failed, naming it, and the next day's run lists it again.
 */
import { NonRetriableError } from 'inngest';
import { inngest } from './client';

export const RENEWAL_REMINDER_FN_ID = 'crawlmouse.billing.renewal-reminder';

/** The most reminders one run sends. */
export const RENEWAL_REMINDER_LIMIT = 100;

export interface RenewalReminderPorts {
  /** The time now, in ms since the epoch. */
  now(): number;
  /** At most `limit` subscription ids whose reminder is due at `at`. */
  due(at: Date, limit: number): Promise<string[]>;
  /** Sends the subscription's reminder if it is still due at `at`; answers what happened. */
  send(subscriptionId: string, at: Date): Promise<string>;
}

export function createRenewalReminderFn(ports: () => RenewalReminderPorts) {
  return inngest.createFunction(
    { id: RENEWAL_REMINDER_FN_ID, concurrency: { limit: 1 } },
    { cron: '50 14 * * *' },
    async ({ step }) => {
      const at = new Date(await step.run('now', async () => new Date(ports().now()).toISOString()));
      const due = await step.run('due', () => ports().due(at, RENEWAL_REMINDER_LIMIT));
      const outcomes: Record<string, number> = {};
      const failed: string[] = [];
      for (const id of due) {
        try {
          const outcome = await step.run(`send-${id}`, () => ports().send(id, at));
          outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
        } catch {
          failed.push(id);
        }
      }
      if (failed.length > 0) {
        throw new NonRetriableError(
          `renewal reminder: ${failed.length} of ${due.length} failed: ${failed.join(', ')}`,
        );
      }
      return { due: due.length, outcomes };
    },
  );
}
