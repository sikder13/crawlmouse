import { describe, expect, it, vi } from 'vitest';
import { inngest } from './client';
import { PLAN_CONCURRENCY_CAP } from './concurrency';
import {
  createFollowUpFn,
  FOLLOW_UP_DELAY,
  FOLLOW_UP_FN_ID,
  type FollowUpHandlers,
} from './follow-up';
import { MAIL_RETRIES } from './mail';

/** Named as the mailer names it: `guarded` rethrows a `MailRetry`, by its name. */
class MailRetry extends Error {
  constructor() {
    super('mail send to be retried: busy');
    this.name = 'MailRetry';
  }
}

type Handler = (ctx: { event: unknown; step: unknown }) => Promise<unknown>;

/** Runs the function with steps that record their order and a sleep that passes at once. */
async function run(over: Partial<FollowUpHandlers> = {}) {
  const order: string[] = [];
  const h: FollowUpHandlers = {
    host: vi.fn(async () => 'shop.example'),
    send: vi.fn(async () => 'sent'),
    ...over,
  };
  const step = {
    run: async (id: string, f: () => unknown) => {
      order.push(id);
      return f();
    },
    sleep: async (id: string, time: string) => void order.push(`${id}: ${time}`),
  };
  const fn = createFollowUpFn(() => h) as unknown as { fn: Handler };
  const out = fn.fn({ event: { data: { checkId: 'c1' } }, step });
  return { h, order, out: await out };
}

describe('the day-2 follow-up function (issue #529)', () => {
  it('runs once per check on the request event, with no cron', () => {
    const fn = createFollowUpFn(() => {
      throw new Error('built when it runs, not when it is registered');
    });
    const config = (
      fn as unknown as {
        getConfig(o: { baseUrl: URL; appPrefix: string }): Record<string, unknown>[];
      }
    ).getConfig({
      baseUrl: new URL('https://crawlmouse.com/api/webhooks/inngest'),
      appPrefix: inngest.id,
    })[0]!;
    expect(config).toMatchObject({
      id: `crawlmouse-${FOLLOW_UP_FN_ID}`,
      triggers: [{ event: 'follow_up.requested' }],
      idempotency: 'event.data.checkId',
      steps: { step: { retries: { attempts: MAIL_RETRIES } } },
    });
    expect((config.concurrency as { limit: number }).limit).toBeLessThanOrEqual(
      PLAN_CONCURRENCY_CAP,
    );
  });

  it('reads the host, waits two days, then sends with that host', async () => {
    expect(FOLLOW_UP_DELAY).toBe('2d');
    const { h, order, out } = await run();
    expect(order).toEqual(['host', 'day-2: 2d', 'send']);
    expect(h.send).toHaveBeenCalledTimes(1);
    expect(h.send).toHaveBeenCalledWith('c1', 'shop.example');
    expect(out).toBe('sent');
  });

  it('ends without a wait or a send when there is no such check', async () => {
    const { h, order, out } = await run({ host: vi.fn(async () => null) });
    expect(order).toEqual(['host']);
    expect(h.send).not.toHaveBeenCalled();
    expect(out).toBe('not_found');
  });

  it('throws a send worth retrying, so its step is retried', async () => {
    await expect(run({ send: vi.fn(async () => Promise.reject(new MailRetry())) })).rejects.toThrow(
      'mail send to be retried',
    );
  });
});
