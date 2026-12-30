/**
 * An outgoing webhook's next attempt (issue #659): `crawlmouse.webhook.retry`, registered while
 * V2_WEBHOOKS_AND_DEPLOY_HOOKS is on or in preview. `wait` sleeps until the attempt is due and `attempt`
 * makes it; one that fails asks for the next with an event of its own.
 *
 * The work is injected (apps/web/lib/v2/monitor/webhook.ts, `retryWebhook`): this package does not
 * import the app. The event names ids and a time, and the step answers with short codes.
 */
import { inngest } from './client';
import { sized } from './check';

export const WEBHOOK_RETRY_FN_ID = 'crawlmouse.webhook.retry';
/** Attempts at once, over all destinations. */
const RETRIES_AT_ONCE = 4;

export interface WebhookRetrySteps {
  attempt(accountId: string, deliveryId: string): Promise<{ outcome: string }>;
}

export function createWebhookRetryFn(work: WebhookRetrySteps) {
  return inngest.createFunction(
    { id: WEBHOOK_RETRY_FN_ID, retries: 3, concurrency: { limit: RETRIES_AT_ONCE } },
    { event: 'webhook.retry.requested' },
    async ({ event, step }) => {
      const { accountId, deliveryId, at } = event.data;
      await step.sleepUntil('wait', at);
      return step.run('attempt', async () =>
        sized('attempt', await work.attempt(accountId, deliveryId)),
      );
    },
  );
}
