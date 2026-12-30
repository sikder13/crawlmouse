import { describe, expect, it } from 'vitest';
import { inngest } from './client';
import {
  CONFIRM_POLLS_S,
  createDigestSendFn,
  createDigestTickFn,
  createIncidentConfirmFn,
  createIncidentDeliverFn,
  createIncidentEvaluateFn,
  DELIVER_ROUNDS,
  DIGEST_RETRIES,
  endedLook,
  type IncidentSteps,
  type ToDeliver,
} from './incidents';

const ACCOUNT = 'c0000000-0000-4000-8000-000000000001';
const SITE = 'c0000000-0000-4000-8000-000000000002';
const LOOK = 'c0000000-0000-4000-8000-000000000003';
const CHECK = 'c0000000-0000-4000-8000-000000000004';
const INCIDENT = 'c0000000-0000-4000-8000-000000000005';
const HOUR = '2026-12-01T06:00:00.000Z';

const config = (fn: unknown) =>
  (
    fn as { getConfig(o: { baseUrl: URL; appPrefix: string }): Record<string, unknown>[] }
  ).getConfig({ baseUrl: new URL('https://example.com/api/inngest'), appPrefix: inngest.id })[0]!;

async function run(fn: unknown, event: unknown) {
  const ids: string[] = [];
  const slept: unknown[] = [];
  const sent: unknown[] = [];
  const out = await (fn as { fn: (ctx: unknown) => Promise<unknown> }).fn({
    event,
    step: {
      run: async (id: string, body: () => Promise<unknown>) => (ids.push(id), body()),
      sleep: async (id: string, ms: number) => void (ids.push(id), slept.push(ms)),
      sleepUntil: async (id: string, at: string) => void (ids.push(id), slept.push(at)),
      sendEvent: async (id: string, events: unknown[]) => void (ids.push(id), sent.push(...events)),
    },
  });
  return { out, ids, slept, sent };
}

const opened: ToDeliver = {
  accountId: ACCOUNT,
  incidentId: INCIDENT,
  state: 'opened',
  source: 'hourly_robots_read',
};
const asked = (state: string) => ({
  id: `incident-delivery:${INCIDENT}:${state}`,
  name: 'incident.delivery.requested',
  data: { accountId: ACCOUNT, incidentId: INCIDENT, source: 'hourly_robots_read' },
});

/** What Inngest sends when a function ends: the event that started it, and what it answered. */
const finished = (id: string, data: object, result: unknown) => ({
  name: 'inngest/function.finished',
  data: { function_id: `crawlmouse-${id}`, run_id: 'r', event: { name: 'x', data }, result },
});
const ROBOTS = 'crawlmouse.look.robots-read';
const PAGES = 'crawlmouse.look.pages';
const WATCH = 'crawlmouse.sentinel.watch';

describe('the evaluation', () => {
  const evaluate = (answer: Awaited<ReturnType<IncidentSteps['evaluate']>>) => {
    const got: unknown[] = [];
    const fn = createIncidentEvaluateFn({
      evaluate: async (ended) => (got.push(ended), answer),
    });
    return { fn, got };
  };
  const nothing = { opened: 0, confirming: 0, recovered: 0, deliver: [] };

  it('starts after a check, and after each of the three functions that end a look', () => {
    expect(config(evaluate(nothing).fn)).toMatchObject({
      id: 'crawlmouse-crawlmouse.incident.evaluate',
      triggers: [
        { event: 'check.finished' },
        {
          event: 'inngest/function.finished',
          expression: [ROBOTS, PAGES, WATCH]
            .map((id) => `event.data.function_id == 'crawlmouse-${id}'`)
            .join(' || '),
        },
      ],
    });
  });

  it.each<[string, object, object]>([
    [
      'a check',
      { name: 'check.finished', data: { siteId: SITE, checkId: CHECK, status: 'finished' } },
      { siteId: SITE, checkId: CHECK },
    ],
    [
      'an hourly read',
      finished(ROBOTS, { siteId: SITE, hour: HOUR }, { outcome: 'changed', changes: 1 }),
      { siteId: SITE, look: 'robots', hour: HOUR, outcome: 'changed' },
    ],
    [
      'the watched pages',
      finished(PAGES, { siteId: SITE, lookId: LOOK }, { status: 'done', changed: 1 }),
      { siteId: SITE, look: 'pages', lookId: LOOK },
    ],
    [
      'the daily look',
      finished(WATCH, { siteId: SITE, day: '2026-12-01' }, { moved: 0 }),
      { siteId: SITE, look: 'daily', day: '2026-12-01' },
    ],
  ])('is given what ended: %s', async (_what, event, ended) => {
    const { fn, got } = evaluate(nothing);
    const { out, ids, sent } = await run(fn, event);
    expect(got).toEqual([ended]);
    expect(ids).toEqual(['evaluate']);
    expect(sent).toEqual([]);
    expect(out).toEqual({ opened: 0, confirming: 0, recovered: 0 });
  });

  it('asks for one message per incident and state', async () => {
    const deliver = [opened, { ...opened, state: 'recovered' as const }];
    const { fn } = evaluate({ opened: 1, confirming: 0, recovered: 1, deliver });
    const { out, ids, sent } = await run(fn, { name: 'check.finished', data: { siteId: SITE } });
    expect(ids).toEqual(['evaluate', 'deliver']);
    expect(sent).toEqual([asked('opened'), asked('recovered')]);
    expect(out).toEqual({ opened: 1, confirming: 0, recovered: 1 });
  });

  it('has nothing to do after a read that read nothing', async () => {
    const { fn, got } = evaluate(nothing);
    const event = finished(ROBOTS, { siteId: SITE, hour: HOUR }, { skip: 'already_read' });
    expect((await run(fn, event)).out).toEqual({ skip: 'not_read' });
    expect(got).toEqual([]);
  });

  it('fails on an end that does not say what it ended, rather than pass over the look', () => {
    const { data } = finished(PAGES, { siteId: SITE, lookId: LOOK }, null);
    expect(() => endedLook({ ...data, event: undefined })).toThrow(/names no siteId/);
    expect(() => endedLook({ ...data, event: { data: { siteId: SITE } } })).toThrow(/no lookId/);
    expect(() => endedLook(null)).toThrow();
  });
});

describe('the confirm read', () => {
  type Work = Pick<IncidentSteps, 'confirm' | 'confirmResult'>;
  const fn = (over: Partial<Work>) =>
    createIncidentConfirmFn({
      confirm: async () => ({ batchId: 'b:0' }),
      confirmResult: async () => ({ status: 'running' }),
      ...over,
    });
  const event = {
    data: {
      accountId: ACCOUNT,
      siteId: SITE,
      sighting: { confirm_at: '2026-12-01T06:39:00.000Z' },
    },
  };

  it('waits for its time, and asks for the message of an incident it opened', async () => {
    const mine = fn({ confirm: async () => ({ outcome: 'opened', deliver: [opened] }) });
    expect(config(mine)).toMatchObject({ triggers: [{ event: 'incident.confirm.requested' }] });
    const { out, ids, slept, sent } = await run(mine, event);
    expect(ids).toEqual(['due', 'confirm', 'deliver']);
    expect(slept).toEqual(['2026-12-01T06:39:00.000Z']);
    expect(sent).toEqual([asked('opened')]);
    expect(out).toEqual({ outcome: 'opened' });
  });

  it.each([{ outcome: 'not_confirmed' }, { skip: 'off' }])('asks for none after %j', async (a) => {
    const { out, sent } = await run(fn({ confirm: async () => a }), event);
    expect([out, sent]).toEqual([a, []]);
  });

  it('polls a read of pages until it ends', async () => {
    const reads: unknown[] = [];
    const mine = fn({
      confirmResult: async (_data, ...rest) => {
        reads.push(rest);
        return reads.length < 2 ? { status: 'running' } : { outcome: 'opened', deliver: [opened] };
      },
    });
    const { ids, sent } = await run(mine, event);
    expect(ids).toEqual(['due', 'confirm', 'wait-1', 'result-1', 'wait-2', 'result-2', 'deliver']);
    expect(reads).toEqual([
      ['b:0', false],
      ['b:0', false],
    ]);
    expect(sent).toEqual([asked('opened')]);
  });

  it('says which poll is the last, past the 120 s a batch may take', async () => {
    const lasts: boolean[] = [];
    const mine = fn({
      confirmResult: async (_data, _batch, last) => (lasts.push(last), { status: 'running' }),
    });
    expect((await run(mine, event)).out).toEqual({ outcome: 'failed_look', reason: 'timeout' });
    expect(lasts).toEqual(CONFIRM_POLLS_S.map((_, i) => i === CONFIRM_POLLS_S.length - 1));
    expect(CONFIRM_POLLS_S.reduce((a, b) => a + b, 0)).toBeGreaterThan(120);
  });
});

describe('the delivery', () => {
  const event = { data: asked('opened').data };
  const done = { sent: 1, failed: 0, suppressed: 0, again: null };

  it('delivers one incident at a time, with how it was seen', async () => {
    const calls: unknown[] = [];
    const fn = createIncidentDeliverFn({ deliver: async (...a) => (calls.push(a), done) });
    expect(config(fn)).toMatchObject({
      triggers: [{ event: 'incident.delivery.requested' }],
      concurrency: [{ key: 'event.data.incidentId', limit: 1 }, { limit: 4 }],
    });
    const { out, ids } = await run(fn, event);
    expect([out, ids]).toEqual([done, ['deliver-1']]);
    expect(calls).toEqual([[ACCOUNT, INCIDENT, 'hourly_robots_read']]);
  });

  it('comes back at the time the delivery gives, until nothing waits', async () => {
    const again = '2026-12-01T06:42:00.000Z';
    let n = 0;
    const fn = createIncidentDeliverFn({
      deliver: async () => ({ ...done, again: ++n === 1 ? again : null }),
    });
    const { ids, slept } = await run(fn, event);
    expect(ids).toEqual(['deliver-1', 'again-1', 'deliver-2']);
    expect(slept).toEqual([again]);
  });

  it('stops after its rounds, and at once when it may not deliver', async () => {
    const fn = createIncidentDeliverFn({ deliver: async () => ({ ...done, again: HOUR }) });
    const { ids } = await run(fn, event);
    expect(ids.filter((id) => id.startsWith('deliver-'))).toHaveLength(DELIVER_ROUNDS);
    const held = createIncidentDeliverFn({ deliver: async () => ({ skip: 'no_incident_page' }) });
    expect((await run(held, event)).ids).toEqual(['deliver-1']);
  });
});

describe('the digest', () => {
  it('asks each hour who is due, at a time fixed in a step', async () => {
    const at: string[] = [];
    const fn = createDigestTickFn(
      { digestsDue: async (now) => (at.push(now), { requested: 1 }) },
      () => Date.parse('2026-12-04T09:04:00Z'),
    );
    expect(config(fn)).toMatchObject({ triggers: [{ cron: '3 * * * *' }] });
    // The hour the tick was due in, however late it runs.
    const { out, ids } = await run(fn, { ts: Date.parse('2026-12-04T09:03:00Z') });
    expect([out, ids]).toEqual([{ requested: 1 }, ['now', 'due']]);
    await run(fn, {});
    expect(at).toEqual(['2026-12-04T09:03:00.000Z', '2026-12-04T09:04:00.000Z']);
  });

  it('sends one account’s in one step, tried again four times', async () => {
    const due = { accountId: ACCOUNT, dueAt: '2026-12-04T09:00:00.000Z', week: '2026-12-04' };
    const got: unknown[] = [];
    const fn = createDigestSendFn({
      sendDigest: async (d) => (got.push(d), { sent: 1, outcomes: ['sent'] }),
    });
    expect(DIGEST_RETRIES).toBe(4);
    expect(config(fn)).toMatchObject({
      triggers: [{ event: 'incident.digest.requested' }],
      steps: { step: { retries: { attempts: DIGEST_RETRIES } } },
    });
    expect((await run(fn, { data: due })).ids).toEqual(['send']);
    expect(got).toEqual([due]);
  });
});
