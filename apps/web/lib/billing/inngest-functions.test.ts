import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
// Vitest does not read tsconfig `paths`, through which Next resolves the worker package: map each
// alias to the file it names, so the route and this test share one instance of each module.
vi.mock('@crawlmouse/inngest', () => import('../../../../inngest/client'));
vi.mock('@crawlmouse/inngest/audit', () => import('../../../../inngest/audit'));
vi.mock('@crawlmouse/inngest/billing', () => import('../../../../inngest/billing'));

// The serve route hands its list to `serve`; capture it rather than serve anything.
const served = vi.hoisted(() => ({ functions: null as unknown[] | null }));
vi.mock('inngest/next', () => ({
  serve: (opts: { functions: unknown[] }) => {
    served.functions = opts.functions;
    return { GET: () => {}, POST: () => {}, PUT: () => {} };
  },
}));

// Records the service-role clients made, to show when the clock's dependencies are built.
const clients = vi.hoisted(() => ({ made: [] as unknown[][] }));
vi.mock('@supabase/supabase-js', async (original) => {
  const actual = await original<typeof import('@supabase/supabase-js')>();
  return {
    ...actual,
    createClient: (...args: Parameters<typeof actual.createClient>) => {
      clients.made.push(args);
      return actual.createClient(...args);
    },
  };
});

type Config = {
  id: string;
  triggers: unknown[];
  concurrency?: { limit: number };
  idempotency?: string;
  cancel?: unknown[];
};
const configsOf = (fns: readonly unknown[]): Config[] =>
  fns.flatMap((fn) =>
    (fn as { getConfig(o: { baseUrl: URL; appPrefix: string }): Config[] }).getConfig({
      baseUrl: new URL('https://crawlmouse.com/api/webhooks/inngest'),
      appPrefix: 'crawlmouse',
    }),
  );

afterEach(() => {
  vi.unstubAllEnvs();
  served.functions = null;
  clients.made = [];
});

// These tests import the billing functions, or reset modules and import the Inngest route, inside the
// test. Run alongside other files, two of them outlasted vitest's default 5 s test timeout.
describe('billingFunctions and the nightly reconcile (CC-03 D10)', { timeout: 60_000 }, () => {
  /** Runs the nightly handler with a fake `step` and answers the step ids it ran. */
  async function nightlySteps(): Promise<string[]> {
    const { reconcileBillingHandler } = await import('../../../../inngest/billing');
    const ran: string[] = [];
    const step = {
      run: async (id: string, _body: () => unknown) => {
        ran.push(id);
        return id === 'reconcile-dry-run' ? { dryRun: true } : undefined;
      },
    };
    await reconcileBillingHandler({ step } as never);
    return ran;
  }

  it('leaves the nightly run as v1’s step alone with V2_BILLING unset', async () => {
    const { billingFunctions } = await import('./inngest-functions');
    billingFunctions({ V2_BILLING: '1' });
    billingFunctions({});
    expect(await nightlySteps()).toEqual(['reconcile-dry-run']);
  });

  it('adds the v2 reconcile as the nightly run’s second step with V2_BILLING=1', async () => {
    const { billingFunctions } = await import('./inngest-functions');
    billingFunctions({ V2_BILLING: '1' });
    expect(await nightlySteps()).toEqual(['reconcile-dry-run', 'reconcile-accounts']);
    billingFunctions({});
  });
});

describe('billingFunctions (CC-03 D9)', { timeout: 60_000 }, () => {
  it('is empty unless V2_BILLING is 1', async () => {
    const { billingFunctions } = await import('./inngest-functions');
    for (const env of [{}, { V2_BILLING: '0' }, { V2_BILLING: 'true' }, { V2_BILLING: '' }]) {
      expect(billingFunctions(env)).toEqual([]);
    }
  });

  it('with V2_BILLING=1 holds trialLifecycleFn and pastDueSweepFn, as configured', async () => {
    const { billingFunctions } = await import('./inngest-functions');
    expect(configsOf(billingFunctions({ V2_BILLING: '1' }))).toEqual([
      expect.objectContaining({
        id: 'crawlmouse-crawlmouse.trial.lifecycle',
        triggers: [{ event: 'trial.started' }],
        idempotency: 'event.data.accountId',
        // CC-27b C3: a deletion does not cancel the run (a restore must find it); the run skips its
        // reminder while the account is marked (inngest/trial-lifecycle.test.ts).
        cancel: [{ event: 'trial.converted', if: 'event.data.accountId == async.data.accountId' }],
        concurrency: { limit: 2 },
      }),
      expect.objectContaining({
        id: 'crawlmouse-crawlmouse.billing.past-due-sweep',
        triggers: [{ cron: '0 * * * *' }],
        concurrency: { limit: 1 },
      }),
    ]);
  });

  it('declares its two concurrency limits, both within Hobby’s cap of 5, so a lapse leaves them syncable', async () => {
    const { billingFunctions } = await import('./inngest-functions');
    const configs = configsOf(billingFunctions({ V2_BILLING: '1' }));
    expect(configs.map((c) => c.concurrency?.limit)).toEqual([2, 1]);
    for (const c of configs) expect(c.concurrency!.limit).toBeLessThanOrEqual(5);
  });

  it('builds the clock’s client when a step runs, not when the list is made', async () => {
    const { billingFunctions } = await import('./inngest-functions');
    const [, sweep] = billingFunctions({
      V2_BILLING: '1',
      NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-placeholder',
    });
    expect(clients.made).toEqual([]);
    // Run the sweep's first step, then stop.
    const stop = new Error('stop after the first step');
    const step = {
      run: async (id: string, fn: () => unknown) => {
        if (id !== 'now') throw stop;
        return fn();
      },
    };
    await expect(
      (sweep as unknown as { fn: (ctx: unknown) => Promise<unknown> }).fn({ step }),
    ).rejects.toBe(stop);
    expect(clients.made).toEqual([
      [
        'https://project.supabase.co',
        'service-role-placeholder',
        { auth: { persistSession: false } },
      ],
    ]);
  });
});

describe('billingHeartbeatFunctions (S-04)', { timeout: 60_000 }, () => {
  type Handler = (ctx: { step: unknown }) => Promise<unknown>;
  const step = { run: async (_id: string, fn: () => unknown) => fn() };

  it('is empty when neither hourly billing job is registered', async () => {
    const { billingHeartbeatFunctions } = await import('./inngest-functions');
    expect(billingHeartbeatFunctions({})).toEqual([]);
  });

  it.each([
    [{ V2_BILLING: '1' }, ['crawlmouse.billing.past-due-sweep']],
    [{ V2_CHECKS_PUBLIC: '1' }, ['crawlmouse.trial.clock']],
    [
      { V2_BILLING: '1', V2_CHECKS_PUBLIC: '1' },
      ['crawlmouse.billing.past-due-sweep', 'crawlmouse.trial.clock'],
    ],
  ])('with %o checks %o, the jobs registered', async (env, jobs) => {
    const { billingHeartbeatFunctions } = await import('./inngest-functions');
    const fns = billingHeartbeatFunctions({ ...env, INNGEST_SIGNING_KEY: 'signkey-test-x' });
    expect(configsOf(fns).map((c) => c.id)).toEqual([
      'crawlmouse-crawlmouse.billing.job-heartbeat',
    ]);
    // Inngest answers no summaries: every job checked is missed, and alerted in its own step.
    const fetch = vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    const ran: string[] = [];
    const recording = {
      run: async (id: string, body: () => unknown) => {
        ran.push(id);
        // The alert steps are not run: they would raise a Sentry event.
        return id.startsWith('alert-') ? null : step.run(id, body);
      },
    };
    try {
      const fn = (fns[0] as unknown as { fn: Handler }).fn;
      expect(await fn({ step: recording })).toEqual({ checked: jobs, missed: jobs });
      expect(ran).toEqual(['check', ...jobs.map((j) => `alert-missed-${j}`)]);
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('without a signing key alerts as its own exception and fails', async () => {
    const { billingHeartbeatFunctions } = await import('./inngest-functions');
    const [heartbeat] = billingHeartbeatFunctions({ V2_BILLING: '1' });
    const ran: string[] = [];
    const recording = {
      run: async (id: string, body: () => unknown) => {
        ran.push(id);
        return id.startsWith('alert-') ? null : step.run(id, body);
      },
    };
    const fn = (heartbeat as unknown as { fn: Handler }).fn;
    await expect(fn({ step: recording })).rejects.toThrow('no signing key');
    expect(ran).toEqual(['check', 'alert-error']);
  });
});

describe('the Inngest serve route’s function list', { timeout: 60_000 }, () => {
  // The route registers CC-20b's inngestFunctions(process.env), which holds v1's four as the same
  // objects (lib/v2/pipeline/functions.test.ts); here, which functions in which order.
  async function routeIds(flag: string | undefined): Promise<string[]> {
    vi.stubEnv('V2_BILLING', flag);
    vi.resetModules();
    await import('../../app/api/webhooks/inngest/route');
    return configsOf(served.functions!).map((c) => c.id);
  }

  // auditFn syncs two configs: the function and its onFailure handler.
  const V1 = [
    'crawlmouse-crawlmouse.audit',
    'crawlmouse-crawlmouse.audit-failure',
    'crawlmouse-crawlmouse.stripe-reconcile',
    'crawlmouse-crawlmouse.stripe-reconcile-manual',
    'crawlmouse-crawlmouse.audits-ttl-cleanup',
  ];

  it('with V2_BILLING unset is v1’s four functions, in today’s order', async () => {
    expect(await routeIds(undefined)).toEqual(V1);
  });

  it('with V2_BILLING=1 is v1’s four, first, then the two billing functions, their heartbeat (S-04) and the founder notices (CC-33)', async () => {
    expect(await routeIds('1')).toEqual([
      ...V1,
      'crawlmouse-crawlmouse.trial.lifecycle',
      'crawlmouse-crawlmouse.billing.past-due-sweep',
      'crawlmouse-crawlmouse.billing.job-heartbeat',
      'crawlmouse-crawlmouse.founder.entitlement',
      'crawlmouse-crawlmouse.founder.entitlement-failure',
      'crawlmouse-crawlmouse.founder.sweep',
      'crawlmouse-crawlmouse.founder.sweep-failure',
      'crawlmouse-crawlmouse.founder.digest',
      'crawlmouse-crawlmouse.founder.digest-failure',
    ]);
  });
});
