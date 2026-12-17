import { describe, expect, it, vi } from 'vitest';
import { inngest } from './client';
import {
  createTrialClockFn,
  TRIAL_CLOCK_FN_ID,
  TRIAL_CLOCK_LIMIT,
  type TrialClockDue,
  type TrialClockPorts,
} from './trial-clock';
import type { ClockDecision } from './trial-lifecycle';
import type { BillingJobReport, BillingJobSummary } from './billing-job-report';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const NOW = '2099-03-01T10:20:00.000Z';

const applied = (id: string): ClockDecision => ({
  outcome: 'applied',
  reason: null,
  planned: [{ kind: 'send', id }],
});

type Handler = (ctx: { step: unknown }) => Promise<unknown>;

/** Runs a handler as Inngest does: a recorded step is replayed, a failing one retried, then thrown in. */
function inngestLike(attempts = 3) {
  const memo = new Map<string, { value: unknown } | { error: Error }>();
  const tries = new Map<string, number>();
  const ran: string[] = [];
  let interrupt: () => void = () => {};
  const step = {
    run: async (id: string, fn: () => unknown) => {
      const seen = memo.get(id);
      if (seen) {
        if ('error' in seen) throw seen.error;
        return seen.value;
      }
      ran.push(id);
      try {
        const value = JSON.parse(JSON.stringify((await fn()) ?? null)) as unknown;
        memo.set(id, { value });
        return value;
      } catch (err) {
        const n = (tries.get(id) ?? 0) + 1;
        tries.set(id, n);
        if (n < attempts) {
          interrupt();
          return new Promise(() => {});
        }
        const error = new Error(`step ${id} failed: ${(err as Error).message}`);
        memo.set(id, { error });
        throw error;
      }
    },
  };
  async function execute(handler: Handler): Promise<{ out: unknown } | { error: Error }> {
    for (;;) {
      const stopped = new Promise<null>((resolve) => {
        interrupt = () => resolve(null);
      });
      const settled = handler({ step }).then(
        (out) => ({ out }),
        (error: Error) => ({ error }),
      );
      const result = await Promise.race([settled, stopped]);
      if (result !== null) return result;
    }
  }
  return { execute, memo, ran };
}

function fakeClock(due: TrialClockDue[], over: Partial<TrialClockPorts> = {}) {
  return {
    now: vi.fn<TrialClockPorts['now']>(over.now ?? (() => Date.parse(NOW))),
    due: vi.fn<TrialClockPorts['due']>(
      over.due ?? (async () => ({ due, reminderReadFailed: false })),
    ),
    remind: vi.fn<TrialClockPorts['remind']>(
      over.remind ?? (async (id) => applied(`remind:${id}`)),
    ),
    expire: vi.fn<TrialClockPorts['expire']>(
      over.expire ?? (async (id) => applied(`expire:${id}`)),
    ),
    dispatch: vi.fn<TrialClockPorts['dispatch']>(over.dispatch ?? (async () => {})),
  };
}

function fakeReport() {
  return {
    record: vi.fn<BillingJobReport['record']>(async () => {}),
    alert: vi.fn<BillingJobReport['alert']>(async () => {}),
  };
}

const handlerOf = (clock: TrialClockPorts, report: BillingJobReport = fakeReport()) =>
  (
    createTrialClockFn(
      () => clock,
      () => report,
    ) as unknown as { fn: Handler }
  ).fn;

describe('trialClockFn config', () => {
  it('runs once an hour, off the hour, one run at a time', () => {
    const [config] = (
      createTrialClockFn(() => fakeClock([]), fakeReport) as unknown as {
        getConfig(o: { baseUrl: URL; appPrefix: string }): Record<string, unknown>[];
      }
    ).getConfig({
      baseUrl: new URL('https://crawlmouse.com/api/webhooks/inngest'),
      appPrefix: inngest.id,
    });
    expect(config).toMatchObject({
      id: `crawlmouse-${TRIAL_CLOCK_FN_ID}`,
      triggers: [{ cron: '20 * * * *' }],
      concurrency: { limit: 1 },
    });
    expect(TRIAL_CLOCK_FN_ID).toBe('crawlmouse.trial.clock');
  });
});

describe('trialClockFn steps', () => {
  it('reads the time once, lists at most 100, then applies and sends per account', async () => {
    const clock = fakeClock([
      { accountId: A, kind: 'expire' },
      { accountId: B, kind: 'remind' },
    ]);
    const { execute, ran } = inngestLike();
    const result = await execute(handlerOf(clock));
    expect(ran).toEqual([
      'now',
      'due',
      `expire-${A}`,
      `expire-effects-${A}`,
      `remind-${B}`,
      `remind-effects-${B}`,
      'summary',
    ]);
    expect(TRIAL_CLOCK_LIMIT).toBe(100);
    expect(clock.due).toHaveBeenCalledWith(new Date(NOW), 100);
    expect(clock.expire).toHaveBeenCalledWith(A, new Date(NOW));
    expect(clock.remind).toHaveBeenCalledWith(B, new Date(NOW));
    expect(clock.dispatch.mock.calls).toEqual([
      [[{ kind: 'send', id: `expire:${A}` }]],
      [[{ kind: 'send', id: `remind:${B}` }]],
    ]);
    expect(result).toEqual({ out: summaryOf({ due: 2, processed: 2 }) });
  });

  it('after a failed reminder read, handles the expiries, alerts, and then ends failed', async () => {
    const clock = fakeClock([], {
      due: async () => ({ due: [{ accountId: A, kind: 'expire' }], reminderReadFailed: true }),
    });
    const report = fakeReport();
    const result = await inngestLike().execute(handlerOf(clock, report));
    expect(clock.expire).toHaveBeenCalledTimes(1);
    expect(clock.dispatch).toHaveBeenCalledTimes(1);
    expect((result as { error: Error }).error.message).toContain('reminders could not be read');
    expect(report.record.mock.calls).toEqual([
      [summaryOf({ due: 1, processed: 1, error: 'reminders' })],
    ]);
    expect(report.alert.mock.calls).toEqual([
      [
        {
          job: TRIAL_CLOCK_FN_ID,
          kind: 'exception',
          at: NOW,
          failedAccountIds: [],
          stage: 'reminders',
          expectedAt: null,
          lastRunAt: null,
        },
      ],
    ]);
  });

  it('counts what the machine ignored as skipped, by its reason', async () => {
    const clock = fakeClock(
      [
        { accountId: A, kind: 'expire' },
        { accountId: B, kind: 'expire' },
      ],
      {
        expire: async () => ({ outcome: 'ignored', reason: 'not a no-card trial', planned: [] }),
      },
    );
    expect(await inngestLike().execute(handlerOf(clock))).toEqual({
      out: summaryOf({
        due: 2,
        skipped: { count: 2, reasons: [{ reason: 'not a no-card trial', count: 2 }] },
      }),
    });
  });

  it('a failed send is retried with the recorded plan; the account is not applied again', async () => {
    const clock = fakeClock([{ accountId: A, kind: 'remind' }], {
      dispatch: vi
        .fn<TrialClockPorts['dispatch']>()
        .mockRejectedValueOnce(new Error('send failed'))
        .mockResolvedValue(undefined),
    });
    await inngestLike().execute(handlerOf(clock));
    expect(clock.remind).toHaveBeenCalledTimes(1);
    expect(clock.dispatch).toHaveBeenCalledTimes(2);
  });

  it('an account that keeps failing does not hold up the next, and the run ends failed naming it', async () => {
    const clock = fakeClock(
      [
        { accountId: A, kind: 'expire' },
        { accountId: B, kind: 'expire' },
      ],
      {
        expire: async (id) => {
          if (id === A) throw new Error('down');
          return applied(`expire:${id}`);
        },
      },
    );
    const report = fakeReport();
    const { execute, ran } = inngestLike();
    const result = await execute(handlerOf(clock, report));
    expect(clock.dispatch.mock.calls).toEqual([[[{ kind: 'send', id: `expire:${B}` }]]]);
    expect(result).toMatchObject({ error: expect.any(Error) });
    expect((result as { error: Error }).error.message).toContain(`1 of 2 accounts failed: ${A}`);
    // S-04, partial failure: the summary names the failed account, and the alert is raised.
    expect(ran.slice(-2)).toEqual(['summary', 'alert']);
    expect(report.record.mock.calls).toEqual([
      [summaryOf({ due: 2, processed: 1, failed: { count: 1, accountIds: [A] } })],
    ]);
    expect(report.alert.mock.calls).toEqual([
      [
        {
          job: TRIAL_CLOCK_FN_ID,
          kind: 'failed',
          at: NOW,
          failedAccountIds: [A],
          stage: null,
          expectedAt: null,
          lastRunAt: null,
        },
      ],
    ]);
  });
});

describe('trialClockFn run summary (S-04)', () => {
  it('all succeed: records the summary once and raises no alert', async () => {
    const report = fakeReport();
    const clock = fakeClock([
      { accountId: A, kind: 'expire' },
      { accountId: B, kind: 'remind' },
    ]);
    await inngestLike().execute(handlerOf(clock, report));
    expect(report.record.mock.calls).toEqual([[summaryOf({ due: 2, processed: 2 })]]);
    expect(report.alert).not.toHaveBeenCalled();
  });

  it('nothing due: records a summary of zeros and raises no alert', async () => {
    const report = fakeReport();
    const { execute, ran } = inngestLike();
    expect(await execute(handlerOf(fakeClock([]), report))).toEqual({ out: summaryOf({}) });
    expect(ran).toEqual(['now', 'due', 'summary']);
    expect(report.record.mock.calls).toEqual([[summaryOf({})]]);
    expect(report.alert).not.toHaveBeenCalled();
  });

  it('an unexpected exception listing the accounts records it, alerts, and fails the run with it', async () => {
    const report = fakeReport();
    const clock = fakeClock([], {
      due: async () => {
        throw new Error('accounts read failed');
      },
    });
    const { execute, ran } = inngestLike();
    const result = await execute(handlerOf(clock, report));
    expect((result as { error: Error }).error.message).toContain('accounts read failed');
    expect(ran.slice(-2)).toEqual(['summary', 'alert']);
    expect(report.record.mock.calls).toEqual([[summaryOf({ error: 'due' })]]);
    expect(report.alert.mock.calls[0]![0]).toMatchObject({ kind: 'exception', stage: 'due' });
  });

  it('a summary that cannot be recorded still lets the alert go, and then fails the run', async () => {
    const report = fakeReport();
    report.record.mockRejectedValue(new Error('inngest send failed'));
    const clock = fakeClock([{ accountId: A, kind: 'expire' }], {
      expire: async () => {
        throw new Error('down');
      },
    });
    const result = await inngestLike().execute(handlerOf(clock, report));
    expect(report.alert).toHaveBeenCalledTimes(1);
    expect('error' in result).toBe(true);
  });

  it('holds no address: the summary carries ids, counts and reasons only', async () => {
    const report = fakeReport();
    const clock = fakeClock([{ accountId: A, kind: 'expire' }], {
      expire: async () => {
        throw new Error('owner@example.com could not be read');
      },
    });
    await inngestLike().execute(handlerOf(clock, report));
    expect(JSON.stringify(report.record.mock.calls)).not.toContain('@');
    expect(JSON.stringify(report.alert.mock.calls)).not.toContain('@');
  });
});

function summaryOf(over: Partial<BillingJobSummary>): BillingJobSummary {
  return {
    job: TRIAL_CLOCK_FN_ID,
    at: NOW,
    due: 0,
    processed: 0,
    skipped: { count: 0, reasons: [] },
    failed: { count: 0, accountIds: [] },
    error: null,
    ...over,
  };
}
