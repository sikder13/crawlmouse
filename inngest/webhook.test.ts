import { describe, expect, it } from 'vitest';
import { inngest } from './client';
import { createWebhookRetryFn, WEBHOOK_RETRY_FN_ID } from './webhook';

const ACCOUNT = 'c0000000-0000-4000-8000-000000000001';
const DELIVERY = 'c0000000-0000-4000-8000-000000000002';
const AT = '2026-12-01T06:05:00.000Z';

describe('the webhook retry function (issue #659)', () => {
  it('waits until the attempt is due, then makes one attempt at the delivery the event names', async () => {
    const steps: unknown[] = [];
    const fn = createWebhookRetryFn({
      attempt: async (...ids) => (steps.push(['attempted', ...ids]), { outcome: 'sent' }),
    });
    const config = (
      fn as unknown as {
        getConfig(o: { baseUrl: URL; appPrefix: string }): Record<string, unknown>[];
      }
    ).getConfig({ baseUrl: new URL('https://example.com/api/inngest'), appPrefix: inngest.id })[0];
    expect(config).toMatchObject({
      id: `${inngest.id}-${WEBHOOK_RETRY_FN_ID}`,
      triggers: [{ event: 'webhook.retry.requested' }],
    });

    const out = await (fn as unknown as { fn: (ctx: unknown) => Promise<unknown> }).fn({
      event: { data: { accountId: ACCOUNT, deliveryId: DELIVERY, at: AT } },
      step: {
        sleepUntil: async (id: string, at: string) => void steps.push([id, at]),
        run: async (id: string, body: () => Promise<unknown>) => (steps.push([id]), body()),
      },
    });
    expect(steps).toEqual([['wait', AT], ['attempt'], ['attempted', ACCOUNT, DELIVERY]]);
    expect(out).toEqual({ outcome: 'sent' });
  });
});
