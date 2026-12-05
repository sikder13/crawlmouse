import { NonRetriableError } from 'inngest';
import { describe, expect, it } from 'vitest';
import {
  ALERT_FN_ID,
  ALERT_RETRIES,
  CONFIRM_DELAY_MS,
  createAlertFn,
  type AlertWork,
} from './alerts';
import { LOOK_POLLS_S } from './sentinel';
import { inngest } from './client';
import { PLAN_CONCURRENCY_CAP } from './concurrency';

const CHECK = 'c0000000-0000-4000-8000-000000000002';

const config = (fn: unknown) =>
  (
    fn as { getConfig(o: { baseUrl: URL; appPrefix: string }): Record<string, unknown>[] }
  ).getConfig({ baseUrl: new URL('https://example.com/api/inngest'), appPrefix: inngest.id })[0]!;

async function run(work: AlertWork) {
  const ids: string[] = [];
  const fn = createAlertFn(work, {}) as unknown as { fn: (ctx: unknown) => Promise<unknown> };
  const out = await fn.fn({
    event: { data: { checkId: CHECK, siteId: 's', accountId: null, status: 'finished' } },
    step: {
      run: async (id: string, body: () => Promise<unknown>) => {
        ids.push(id);
        return body();
      },
    },
  });
  return { out, ids };
}

describe('createAlertFn (D5)', () => {
  it('runs on check.finished, with retries for the ledgers’ three attempts, within the plan cap', () => {
    const c = config(
      createAlertFn(
        { plan: async () => ({ skip: 'x' }), deliver: async () => ({ status: 'none' }) },
        {
          INNGEST_ALERT_CONCURRENCY: '500',
        },
      ),
    );
    expect(c).toMatchObject({
      id: `${inngest.id}-${ALERT_FN_ID}`,
      triggers: [{ event: 'check.finished' }],
      concurrency: { limit: PLAN_CONCURRENCY_CAP },
    });
    expect(ALERT_RETRIES).toBeGreaterThanOrEqual(3);
  });

  it('plans, then sends each channel the plan names in its own step', async () => {
    const delivered: string[] = [];
    const { out, ids } = await run({
      plan: async () => ({ fired: 2, channels: ['email', 'slack'] }),
      deliver: async (checkId, channel) => {
        delivered.push(`${checkId} ${channel}`);
        return { status: 'sent', reason: null };
      },
    });
    expect(ids).toEqual(['plan', 'email', 'slack']);
    expect(delivered).toEqual([`${CHECK} email`, `${CHECK} slack`]);
    expect(out).toEqual({
      fired: 2,
      sent: { email: { status: 'sent', reason: null }, slack: { status: 'sent', reason: null } },
    });
  });

  it('stops after the plan when the check alerts nothing', async () => {
    const { out, ids } = await run({
      plan: async () => ({ skip: 'first_check' }),
      deliver: async () => {
        throw new Error('not reached');
      },
    });
    expect(ids).toEqual(['plan']);
    expect(out).toEqual({ skip: 'first_check' });
  });

  it('runs the Slack step when the email step failed every retry, then ends the run failed, not retried', async () => {
    const delivered: string[] = [];
    const err = await run({
      plan: async () => ({ fired: 2, channels: ['email', 'slack'] }),
      deliver: async (_checkId, channel) => {
        if (channel === 'email') throw new Error('mail send to be retried: provider_503');
        delivered.push(channel);
        return { status: 'sent', reason: null };
      },
    }).catch((e: unknown) => e);
    expect(delivered).toEqual(['slack']);
    expect(err).toBeInstanceOf(NonRetriableError);
    expect((err as Error).message).toBe('alert channels failed: email');
  });

  it('runs the email step when the Slack step failed, in the order the plan names them', async () => {
    const delivered: string[] = [];
    const err = await run({
      plan: async () => ({ fired: 1, channels: ['slack', 'email'] }),
      deliver: async (_checkId, channel) => {
        if (channel === 'slack') throw new Error('slack send to be retried: slack_503');
        delivered.push(channel);
        return { status: 'sent', reason: null };
      },
    }).catch((e: unknown) => e);
    expect(delivered).toEqual(['email']);
    expect((err as Error).message).toBe('alert channels failed: slack');
  });
});

describe('owner rule R4: a crawler-access alert waits for a second read', () => {
  type Reads = Parameters<AlertWork['deliver']>[2];
  /** The run with sleeps recorded, and the reads each channel step was given. */
  async function confirmRun(
    work: Omit<AlertWork, 'deliver'>,
  ): Promise<{ ids: string[]; sleeps: [string, number][]; given: Reads[]; out: unknown }> {
    const ids: string[] = [];
    const sleeps: [string, number][] = [];
    const given: Reads[] = [];
    const fn = createAlertFn(
      {
        ...work,
        deliver: async (_c, _ch, reads) => {
          given.push(reads);
          return { status: 'sent', reason: null };
        },
      },
      {},
    ) as unknown as { fn: (ctx: unknown) => Promise<unknown> };
    const out = await fn.fn({
      event: { data: { checkId: CHECK, siteId: 's', accountId: null, status: 'finished' } },
      step: {
        run: async (id: string, body: () => Promise<unknown>) => {
          ids.push(id);
          return body();
        },
        sleep: async (id: string, ms: number) => void sleeps.push([id, ms]),
      },
    });
    return { ids, sleeps, given, out };
  }

  it('waits ten minutes before the second read (note 040)', () => {
    expect(CONFIRM_DELAY_MS).toBe(10 * 60 * 1000);
  });

  it('sends at once, with no reads, when no fired change needs confirming', async () => {
    const r = await confirmRun({
      plan: async () => ({ fired: 1, channels: ['email'], confirm: [] }),
      post: async () => {
        throw new Error('not reached');
      },
      read: async () => {
        throw new Error('not reached');
      },
    });
    expect(r.ids).toEqual(['plan', 'email']);
    expect(r.sleeps).toEqual([]);
    expect(r.given).toEqual([null]);
  });

  it('waits, reads once, and hands every channel the same reads', async () => {
    const r = await confirmRun({
      plan: async () => ({ fired: 1, channels: ['email', 'slack'], confirm: ['a', 'b'] }),
      post: async (_c, n) => ({ batchId: `batch-${n}` }),
      read: async (_c, batchId, changes) => ({
        status: 'done',
        readings: Object.fromEntries(changes.map((id) => [id, id === 'a' ? 'agree' : 'disagree'])),
        at: `at-${batchId}`,
      }),
    });
    expect(r.sleeps[0]).toEqual(['confirm-wait', CONFIRM_DELAY_MS]);
    expect(r.ids).toEqual(['plan', 'confirm-1', 'confirm-result-1-1', 'email', 'slack']);
    const reads = {
      first: { a: 'agree', b: 'disagree' },
      firstAt: 'at-batch-1',
      second: null,
      secondAt: null,
    };
    expect(r.given).toEqual([reads, reads]);
  });

  it('reads again after another wait, only for what the first read left unread', async () => {
    const asked: string[][] = [];
    const r = await confirmRun({
      plan: async () => ({ fired: 1, channels: ['email'], confirm: ['a', 'u'] }),
      post: async (_c, n) => ({ batchId: `batch-${n}` }),
      read: async (_c, batchId, changes) => {
        asked.push([...changes]);
        return {
          status: 'done',
          readings: Object.fromEntries(
            changes.map((id) => [id, batchId === 'batch-1' && id === 'u' ? 'unread' : 'agree']),
          ),
          at: `at-${batchId}`,
        };
      },
    });
    expect(asked).toEqual([['a', 'u'], ['u']]);
    expect(r.sleeps.filter(([id]) => id === 'confirm-wait' || id === 'confirm-again')).toEqual([
      ['confirm-wait', CONFIRM_DELAY_MS],
      ['confirm-again', CONFIRM_DELAY_MS],
    ]);
    expect(r.given).toEqual([
      {
        first: { a: 'agree', u: 'unread' },
        firstAt: 'at-batch-1',
        second: { u: 'agree' },
        secondAt: 'at-batch-2',
      },
    ]);
  });

  it('a read that cannot be posted, or fails, counts every change unread, and is tried once more', async () => {
    let posts = 0;
    const r = await confirmRun({
      plan: async () => ({ fired: 1, channels: ['email'], confirm: ['a'] }),
      post: async () => (++posts === 1 ? { unread: 'worker_busy' } : { batchId: 'b2' }),
      read: async () => ({ status: 'failed' }),
    });
    expect(posts).toBe(2);
    expect(r.given).toEqual([
      { first: { a: 'unread' }, firstAt: null, second: { a: 'unread' }, secondAt: null },
    ]);
  });

  it('polls a running read on the sentinel look’s schedule, and gives up unread at its end', async () => {
    const r = await confirmRun({
      plan: async () => ({ fired: 1, channels: ['email'], confirm: ['a'] }),
      post: async (_c, n) => ({ batchId: `b${n}` }),
      read: async () => ({ status: 'running' }),
    });
    const polls = r.ids.filter((id) => id.startsWith('confirm-result-1-'));
    expect(polls.length).toBe(LOOK_POLLS_S.length);
    expect(r.given).toEqual([
      { first: { a: 'unread' }, firstAt: null, second: { a: 'unread' }, secondAt: null },
    ]);
  });
});
