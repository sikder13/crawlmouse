import { describe, expect, it, vi } from 'vitest';
import { inngest } from './client';
import {
  BILLING_HEARTBEAT_FN_ID,
  createBillingHeartbeatFn,
  heartbeatCheck,
  PAST_DUE_SWEEP_SCHEDULE,
  TRIAL_CLOCK_SCHEDULE,
  type HeartbeatWork,
} from './billing-heartbeat';
import { createPastDueSweepFn } from './past-due-sweep';
import { createTrialClockFn } from './trial-clock';

const SWEEP = PAST_DUE_SWEEP_SCHEDULE.job;
const CLOCK = TRIAL_CLOCK_SCHEDULE.job;
const JOBS = [PAST_DUE_SWEEP_SCHEDULE, TRIAL_CLOCK_SCHEDULE];
/** The heartbeat's own slot: 10:45. The slots it checks are 10:00 (sweep) and 10:20 (clock). */
const NOW = Date.parse('2099-03-01T10:45:00.000Z');

type Config = { id: string; triggers: { cron?: string }[]; concurrency?: { limit: number } };
const configOf = (fn: unknown): Config =>
  (fn as { getConfig(o: { baseUrl: URL; appPrefix: string }): Config[] }).getConfig({
    baseUrl: new URL('https://crawlmouse.com/api/webhooks/inngest'),
    appPrefix: inngest.id,
  })[0]!;

const noReport = () => ({ record: async () => {}, alert: async () => {} });

describe('the heartbeat’s schedules', () => {
  it('are the jobs’ own cron literals', () => {
    const sweep = configOf(createPastDueSweepFn(() => ({}) as never, noReport));
    const clock = configOf(createTrialClockFn(() => ({}) as never, noReport));
    expect(sweep.triggers).toEqual([{ cron: `${PAST_DUE_SWEEP_SCHEDULE.minute} * * * *` }]);
    expect(clock.triggers).toEqual([{ cron: `${TRIAL_CLOCK_SCHEDULE.minute} * * * *` }]);
    expect(sweep.id).toBe(`crawlmouse-${SWEEP}`);
    expect(clock.id).toBe(`crawlmouse-${CLOCK}`);
  });

  it('runs at :45, one run at a time', () => {
    expect(configOf(createBillingHeartbeatFn(JOBS, () => ({}) as never))).toMatchObject({
      id: `crawlmouse-${BILLING_HEARTBEAT_FN_ID}`,
      triggers: [{ cron: '45 * * * *' }],
      concurrency: { limit: 1 },
    });
  });
});

describe('heartbeatCheck (fake clock)', () => {
  it('finds nothing missed when both jobs ran in their slots', () => {
    const runs = [
      { job: SWEEP, at: '2099-03-01T10:00:02.000Z' },
      { job: CLOCK, at: '2099-03-01T10:20:01.000Z' },
    ];
    expect(heartbeatCheck(JOBS, runs, new Date(NOW))).toEqual([]);
  });

  it('missed run: a job with no run in its slot is named, with its last run', () => {
    const runs = [
      { job: SWEEP, at: '2099-03-01T09:00:03.000Z' },
      { job: CLOCK, at: '2099-03-01T10:20:01.000Z' },
    ];
    expect(heartbeatCheck(JOBS, runs, new Date(NOW))).toEqual([
      {
        job: SWEEP,
        expectedAt: '2099-03-01T10:00:00.000Z',
        lastRunAt: '2099-03-01T09:00:03.000Z',
      },
    ]);
  });

  it('missed run: with no summaries at all, both jobs are missed with no last run', () => {
    expect(heartbeatCheck(JOBS, [], new Date(NOW))).toEqual([
      { job: SWEEP, expectedAt: '2099-03-01T10:00:00.000Z', lastRunAt: null },
      { job: CLOCK, expectedAt: '2099-03-01T10:20:00.000Z', lastRunAt: null },
    ]);
  });

  it('does not count a slot still inside its grace: at 10:30 the clock’s 10:20 run is not yet due', () => {
    const runs = [{ job: SWEEP, at: '2099-03-01T10:00:02.000Z' }];
    // 10:30 less the 15-minute grace is 10:15: the clock's latest checked slot is 09:20.
    const at = new Date('2099-03-01T10:30:00.000Z');
    expect(
      heartbeatCheck(JOBS, [...runs, { job: CLOCK, at: '2099-03-01T09:20:00.000Z' }], at),
    ).toEqual([]);
  });
});

describe('the heartbeat function', () => {
  type Handler = (ctx: { step: unknown }) => Promise<unknown>;
  function harness(over: Partial<HeartbeatWork> = {}) {
    const ran: string[] = [];
    const step = {
      run: async (id: string, fn: () => unknown) => {
        ran.push(id);
        return JSON.parse(JSON.stringify((await fn()) ?? null)) as unknown;
      },
    };
    const work = {
      now: () => NOW,
      history: vi.fn<HeartbeatWork['history']>(over.history ?? (async () => [])),
      alert: vi.fn<HeartbeatWork['alert']>(async () => {}),
    };
    const fn = (createBillingHeartbeatFn(JOBS, () => work) as unknown as { fn: Handler }).fn;
    return { go: () => fn({ step }), ran, work };
  }

  it('alerts nothing when every job ran, and reads three hours back', async () => {
    const h = harness({
      history: async () => [
        { job: SWEEP, at: '2099-03-01T10:00:02.000Z' },
        { job: CLOCK, at: '2099-03-01T10:20:01.000Z' },
      ],
    });
    expect(await h.go()).toEqual({ checked: [SWEEP, CLOCK], missed: [] });
    expect(h.ran).toEqual(['check']);
    expect(h.work.history).toHaveBeenCalledWith(new Date(NOW - 3 * 3_600_000));
    expect(h.work.alert).not.toHaveBeenCalled();
  });

  it('missed run: alerts once per job that did not run, in a step of its own', async () => {
    const h = harness({ history: async () => [{ job: CLOCK, at: '2099-03-01T10:20:01.000Z' }] });
    expect(await h.go()).toEqual({ checked: [SWEEP, CLOCK], missed: [SWEEP] });
    expect(h.ran).toEqual(['check', `alert-missed-${SWEEP}`]);
    expect(h.work.alert.mock.calls).toEqual([
      [
        {
          job: SWEEP,
          kind: 'missed',
          at: new Date(NOW).toISOString(),
          failedAccountIds: [],
          stage: null,
          expectedAt: '2099-03-01T10:00:00.000Z',
          lastRunAt: null,
        },
      ],
    ]);
  });

  it('a history that cannot be read alerts as the heartbeat’s own exception, then fails', async () => {
    const h = harness({
      history: async () => {
        throw new Error('Inngest answered 500');
      },
    });
    await expect(h.go()).rejects.toThrow('Inngest answered 500');
    expect(h.ran).toEqual(['check', 'alert-error']);
    expect(h.work.alert.mock.calls[0]![0]).toMatchObject({
      job: BILLING_HEARTBEAT_FN_ID,
      kind: 'exception',
      stage: 'check',
    });
  });
});
