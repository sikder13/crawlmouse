import { afterEach, describe, expect, it, vi } from 'vitest';
import { FUNCTIONS, registered, type Flag } from '../../../../../scripts/golive/budget';
import {
  functionCountsByStep,
  syncedFunctionCount,
  syncedWithSprint,
} from '../../../../../scripts/golive/inngest-sync';
import { STEPS, flagsAfter } from '../../../../../scripts/golive/steps';

// CC-35: the go-live checklist tells the owner how many functions Inngest must list after each step
// (scripts/golive/inngest-sync.ts, from budget.ts's hand-kept FUNCTIONS table). This holds that number
// to what the serve route registers with those flags: each function's synced configs, failure
// handlers included, as Inngest receives them on a sync.

// The billing functions load modules that import 'server-only', which throws outside Next.
vi.mock('server-only', () => ({}));

type Config = { id: string };
const configsOf = (fns: readonly unknown[]): Config[] =>
  fns.flatMap((fn) =>
    (fn as { getConfig(o: { baseUrl: URL; appPrefix: string }): Config[] }).getConfig({
      baseUrl: new URL('https://crawlmouse.com/api/webhooks/inngest'),
      appPrefix: 'crawlmouse',
    }),
  );

const FLAGS = ['V2_PIPELINE', 'V2_ACCOUNT_DOOR', 'V2_CHECKS_PUBLIC', 'V2_BILLING'] as const;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("golive:check's Inngest functions per step", () => {
  it.each(STEPS)(
    'equals what the serve route syncs with the flags set once step %i is done',
    async (step) => {
      const on = new Set<string>(flagsAfter(step));
      for (const flag of FLAGS) vi.stubEnv(flag, on.has(flag) ? '1' : '');
      vi.resetModules();
      const { inngestFunctions } = await import('./functions');
      const synced = configsOf(inngestFunctions(process.env)).map((c) => c.id);
      // The same functions, by id, not only as many: a failure handler syncs as `<id>-failure`.
      const expected = FUNCTIONS.filter((f) =>
        registered(f, new Set<Flag>(flagsAfter(step))),
      ).flatMap((f) =>
        f.onFailure ? [`crawlmouse-${f.id}`, `crawlmouse-${f.id}-failure`] : [`crawlmouse-${f.id}`],
      );
      expect([...synced].sort()).toEqual([...expected].sort());
      expect(synced.length).toBe(syncedFunctionCount(step));
    },
    // Each case imports the serve route's whole function graph afresh; under load that took over 5 s.
    30_000,
  );

  // Issue #641: V2_MONITORING_ENGINE is no switch-on step's. Unset, as above, it adds nothing; `1` and
  // `preview` both register its three functions, from step 4 on.
  it.each([
    [3, '1'],
    [4, '1'],
    [5, '1'],
    [5, 'preview'],
    [5, '0'],
  ] as const)(
    'equals it too at step %i with V2_MONITORING_ENGINE set to %s',
    async (step, value) => {
      const on = new Set<string>(flagsAfter(step));
      for (const flag of FLAGS) vi.stubEnv(flag, on.has(flag) ? '1' : '');
      vi.stubEnv('V2_MONITORING_ENGINE', value);
      vi.resetModules();
      const { inngestFunctions } = await import('./functions');
      const synced = configsOf(inngestFunctions(process.env)).map((c) => c.id);
      const looks = synced.filter((id) => id.startsWith('crawlmouse-crawlmouse.look.')).sort();
      expect(looks).toEqual(
        value === '0' || step === 3
          ? []
          : [
              'crawlmouse-crawlmouse.look.pages',
              'crawlmouse-crawlmouse.look.robots-read',
              'crawlmouse-crawlmouse.look.robots-tick',
            ],
      );
      expect(synced.length).toBe(
        syncedWithSprint(step, value === '0' ? [] : ['V2_MONITORING_ENGINE']),
      );
    },
    30_000,
  );
});

// Issue #659: V2_WEBHOOKS_AND_DEPLOY_HOOKS registers one function, the webhook retry, from step 4 on.
describe('the webhook switch', () => {
  it.each([
    [3, '1', 0],
    [4, '1', 1],
    [5, 'preview', 1],
    [5, '0', 0],
    [5, '', 0],
  ] as const)(
    'at step %i, set to %j, registers %i function',
    async (step, value, n) => {
      const on = new Set<string>(flagsAfter(step));
      for (const flag of FLAGS) vi.stubEnv(flag, on.has(flag) ? '1' : '');
      vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', value);
      vi.resetModules();
      const { inngestFunctions } = await import('./functions');
      const synced = configsOf(inngestFunctions(process.env)).map((c) => c.id);
      expect(synced.filter((id) => id.includes('webhook'))).toEqual(
        n === 1 ? ['crawlmouse-crawlmouse.webhook.retry'] : [],
      );
      expect(synced.length).toBe(syncedFunctionCount(step) + n);
      if (n === 1) {
        expect(syncedWithSprint(step, ['V2_WEBHOOKS_AND_DEPLOY_HOOKS'])).toBe(synced.length);
      }
    },
    30_000,
  );

  it('makes 46 functions 47 alone, and 51 with the monitoring engine', () => {
    expect(syncedWithSprint(5, ['V2_WEBHOOKS_AND_DEPLOY_HOOKS'])).toBe(47);
    expect(syncedWithSprint(5, ['V2_MONITORING_ENGINE', 'V2_WEBHOOKS_AND_DEPLOY_HOOKS'])).toBe(51);
  });

  // Issue #763: the deploy look is registered while both switches are on or in preview.
  it.each([
    ['1', '1', true],
    ['preview', 'preview', true],
    ['1', '', false],
    ['', '1', false],
  ] as const)(
    'with V2_MONITORING_ENGINE=%j and V2_WEBHOOKS_AND_DEPLOY_HOOKS=%j, the deploy look registered is %j',
    async (engine, hooks, is) => {
      for (const flag of FLAGS) vi.stubEnv(flag, '1');
      vi.stubEnv('V2_MONITORING_ENGINE', engine);
      vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', hooks);
      vi.resetModules();
      const { inngestFunctions } = await import('./functions');
      const synced = configsOf(inngestFunctions(process.env)).map((c) => c.id);
      expect(synced.includes('crawlmouse-crawlmouse.look.deploy')).toBe(is);
      const sprint = [
        ...(engine ? (['V2_MONITORING_ENGINE'] as const) : []),
        ...(hooks ? (['V2_WEBHOOKS_AND_DEPLOY_HOOKS'] as const) : []),
      ];
      expect(synced.length).toBe(syncedWithSprint(5, sprint));
    },
    30_000,
  );
});

// Issue #703: the incident functions need both of the sprint's switches. With either off the list is
// what it is without them, and with both on they come after it.
describe('the incident functions', () => {
  const INCIDENTS = ['evaluate', 'confirm', 'deliver', 'digest-tick', 'digest-send'].map(
    (name) => `crawlmouse-crawlmouse.incident.${name}`,
  );
  const syncedWith = async (step: (typeof STEPS)[number], engine: string, incidents: string) => {
    const on = new Set<string>(flagsAfter(step));
    for (const flag of FLAGS) vi.stubEnv(flag, on.has(flag) ? '1' : '');
    vi.stubEnv('V2_MONITORING_ENGINE', engine);
    vi.stubEnv('V2_INCIDENT_ALERTS', incidents);
    const { inngestFunctions } = await import('./functions');
    return configsOf(inngestFunctions(process.env)).map((c) => c.id);
  };

  it.each([
    ['', ''],
    ['1', ''],
    ['1', '0'],
    ['1', 'true'],
    ['preview', ''],
    ['', '1'],
    ['0', '1'],
    ['', 'preview'],
  ])('are none with the engine at %j and the incidents at %j', async (engine, incidents) => {
    const without = await syncedWith(5, engine, '');
    expect(await syncedWith(5, engine, incidents)).toEqual(without);
    expect(without.filter((id) => id.includes('.incident.'))).toEqual([]);
    const looks = ['1', 'preview'].includes(engine);
    expect(without).toHaveLength(looks ? 49 : 46);
  });

  it.each([
    ['1', '1'],
    ['1', 'preview'],
    ['preview', '1'],
    ['preview', 'preview'],
  ])('are the last five with the engine at %j and the incidents at %j', async (engine, on) => {
    const without = await syncedWith(5, engine, '');
    expect(await syncedWith(5, engine, on)).toEqual([...without, ...INCIDENTS]);
  });

  it('wait for both pipeline flags, and are counted as the budget counts them', async () => {
    const both = ['V2_MONITORING_ENGINE', 'V2_INCIDENT_ALERTS'] as const;
    expect(await syncedWith(3, '1', '1')).toHaveLength(syncedWithSprint(3, both));
    expect([3, 4, 5].map((step) => syncedWithSprint(step as 3 | 4 | 5, both))).toEqual([
      16, 52, 54,
    ]);
    expect(syncedWithSprint(5, ['V2_INCIDENT_ALERTS'])).toBe(46);
  });
});

// CC-GL D2 put the removed-site purge in the expiry's run as a step, not a function of its own. The
// case above holds the serve route to budget.ts's table; this holds the table to the counts the
// owner's checklist printed before that change, so a purge registered as a new function (in the
// route and the table together) fails here.
// The functions added since are the trial clock, row 23's sentinel tick and watch, and row 18's
// competitor audits, all at step 4 (both flags they need are on from there), and row 17's full
// render and its failure handler, from step 2 (V2_PIPELINE). S-04's billing job heartbeat joins at
// step 4 (V2_CHECKS_PUBLIC, the first of its two flags). Issue #492's replay of a failed save and its
// failure handler join from step 2 (V2_PIPELINE). Issue #529's day-2 follow-up joins at step 4
// (V2_CHECKS_PUBLIC).
describe('the function counts per step, as before CC-GL D2', () => {
  it('are unchanged but for the functions added since', () => {
    expect(functionCountsByStep()).toBe(
      'after step 1: 5; after step 2: 16; after step 3: 16; after step 4: 44; after step 5: 46',
    );
  });

  it('is 46 with the monitoring engine off and 49 with it on (issue #641)', () => {
    expect(syncedFunctionCount(5)).toBe(46);
    expect(syncedWithSprint(5, ['V2_MONITORING_ENGINE'])).toBe(49);
    expect(syncedWithSprint(4, ['V2_MONITORING_ENGINE'])).toBe(47);
  });
});

// S-644's renewal reminder is behind V2_YEARLY_RENEWAL_EMAIL, which no step sets: the route syncs one
// function more with it set, and the counts above stay.
describe('the renewal reminder', () => {
  const ALL_ON = Object.fromEntries(FLAGS.map((f) => [f, '1']));
  it.each([
    [undefined, 46],
    ['0', 46],
    ['1', 47],
    ['preview', 47],
  ])(
    'V2_YEARLY_RENEWAL_EMAIL=%j syncs %i functions with every step done',
    async (value, count) => {
      const { inngestFunctions } = await import('./functions');
      const ids = configsOf(inngestFunctions({ ...ALL_ON, V2_YEARLY_RENEWAL_EMAIL: value })).map(
        (c) => c.id,
      );
      expect(ids).toHaveLength(count);
      expect(ids.includes('crawlmouse-crawlmouse.billing.renewal-reminder')).toBe(count === 47);
    },
    30_000,
  );
});
