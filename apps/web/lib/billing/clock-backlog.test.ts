/**
 * S-01's backlog read, report and reconciliation against every migration on PGlite, through the
 * same PostgREST calls production makes and the production entitlement store. The seeded accounts
 * include the shape the jobs failed on: a Pro row holding Free's limits 1/1/0.
 */
import type { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { postgrestOver } from '../../__tests__/helpers/postgrest-pglite';
import { doorDb } from '../../__tests__/v2/_lib/door-pglite';
import { BACKLOG_PAGE, readBacklog, reconcileBacklog, reportBacklog } from './clock-backlog';
import type { EffectSinks, InngestSend } from './effects';
import {
  applyEntitlementTransition,
  supabaseEntitlementStore,
  type EntitlementStore,
} from './state-machine-apply';
import type { EntitlementEvent } from './state-machine';

const DAY = 86_400_000;
const T = Date.parse('2099-01-01T00:00:00.000Z');
const at = (ms: number) => new Date(T + ms);
/** After every seeded trial's end (T + 14 days) and every seeded grace (T + 1 + 7 days). */
const NOW = at(30 * DAY);

let db: PGlite;
let store: EntitlementStore;
beforeEach(async () => {
  db = await doorDb();
  store = supabaseEntitlementStore(postgrestOver(db));
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
}, 60_000);
afterEach(async () => {
  vi.restoreAllMocks();
  await db?.close();
});

async function newAccount(): Promise<string> {
  const user = await db.query<{ id: string }>(
    `insert into auth.users (id, email) values (gen_random_uuid(), gen_random_uuid() || '@example.com')
     returning id`,
  );
  const { rows } = await db.query<{ a: string }>(
    `select default_account_id as a from public.users where id = $1`,
    [user.rows[0]!.id],
  );
  return rows[0]!.a;
}

async function apply(id: string, ...events: EntitlementEvent[]) {
  for (const e of events) {
    const r = await applyEntitlementTransition(store, id, e);
    if (r.transition.outcome !== 'applied') throw new Error(`setup ${e.type} was ignored`);
  }
}

async function noCardTrial(): Promise<string> {
  const id = await newAccount();
  await apply(id, { type: 'trial_started', at: at(0), variant: 'no_card' });
  return id;
}

async function pastDue(): Promise<string> {
  const id = await newAccount();
  const sub = `sub_${id.replaceAll('-', '')}`;
  await apply(
    id,
    {
      type: 'checkout_completed',
      at: at(0),
      plan: 'pro',
      subscriptionId: sub,
      subscriptionStatus: 'active',
      extras: { seats: 0, sites: 0 },
    },
    { type: 'invoice_payment_failed', at: at(DAY), subscriptionId: sub },
  );
  return id;
}

const freeLimits = (id: string) =>
  db.query(
    `update public.accounts set seat_limit = 1, site_limit = 1, competitor_limit = 0 where id = $1`,
    [id],
  );

async function snapshotOf() {
  const { rows } = await db.query<{ id: string; state: string; v: number }>(
    `select id, state, entitlement_version as v from public.accounts order by id`,
  );
  return rows;
}

/** Two of each kind, one of each in the 1/1/0 shape, plus accounts the clock has no business with. */
async function seed() {
  const trial = await noCardTrial();
  const staleTrial = await noCardTrial();
  const lapsing = await pastDue();
  const staleLapsing = await pastDue();
  await freeLimits(staleTrial);
  await freeLimits(staleLapsing);
  await newAccount(); // Free
  const live = await newAccount(); // a trial still running at NOW
  await apply(live, { type: 'trial_started', at: at(20 * DAY), variant: 'no_card' });
  return { trial, staleTrial, lapsing, staleLapsing, live };
}

function capture() {
  const sent: InngestSend[] = [];
  const sinks: EffectSinks = {
    send: async (events) => void sent.push(...events),
    cancel: async () => {
      throw new Error('no cancel');
    },
    alert: async () => {
      throw new Error('no alert');
    },
  };
  return { sent, sinks };
}

describe('readBacklog and reportBacklog', () => {
  it('counts trials past their end and past-due accounts past their grace, and of each the 1/1/0 shape', async () => {
    await seed();
    const report = reportBacklog(await readBacklog(postgrestOver(db), NOW), NOW);
    expect(report).toEqual({
      at: NOW.toISOString(),
      distinctAccounts: 4,
      trialsPastExpiry: { accounts: 2, limitsMismatch: 1 },
      pastDueNotDowngraded: { accounts: 2, limitsMismatch: 1 },
    });
  });

  it('the report carries counts only: no account id and no address', async () => {
    const { trial } = await seed();
    const json = JSON.stringify(reportBacklog(await readBacklog(postgrestOver(db), NOW), NOW));
    expect(json).not.toContain(trial);
    expect(json).not.toContain('@');
  });

  it('reads past one page, and the default page fits under PostgREST’s 1000-row cap', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push(await noCardTrial());
    const rows = await readBacklog(postgrestOver(db), NOW, 2);
    expect(rows.map((r) => r.accountId).sort()).toEqual([...ids].sort());
    expect(BACKLOG_PAGE).toBeLessThanOrEqual(1000);
  });

  it('a failed read throws, naming the failure', async () => {
    await db.query(`alter table public.accounts rename column trial_variant to tv_broken`);
    await db.query(`alter table public.accounts rename column past_due_since to pds_broken`);
    const broken = postgrestOver(db);
    await expect(readBacklog(broken, NOW)).rejects.toThrow(/backlog read failed/);
  });
});

describe('reconcileBacklog', () => {
  it('is a dry run by default: logs one line per account, writes and sends nothing', async () => {
    const { trial, staleTrial, lapsing, staleLapsing } = await seed();
    const before = await snapshotOf();
    const { sent, sinks } = capture();
    const lines: string[] = [];
    const summary = await reconcileBacklog({
      sb: postgrestOver(db),
      store,
      sinks,
      at: NOW,
      log: (l) => lines.push(l),
    });
    expect(summary.write).toBe(false);
    expect(summary.outcomes).toEqual({
      would_apply: 4,
      would_ignore: 0,
      applied: 0,
      ignored: 0,
      failed: 0,
    });
    expect(await snapshotOf()).toEqual(before);
    expect(sent).toEqual([]);
    expect(lines[0]).toMatch(/^DRY RUN at /);
    for (const [id, line] of [
      [trial, `would_apply ${trial} trial_expired pro_trial -> free`],
      [staleTrial, `would_apply ${staleTrial} trial_expired pro_trial -> free limits:mismatch`],
      [lapsing, `would_apply ${lapsing} past_due_lapsed past_due -> free`],
      [
        staleLapsing,
        `would_apply ${staleLapsing} past_due_lapsed past_due -> free limits:mismatch`,
      ],
    ] as const) {
      expect(lines.filter((l) => l.includes(id))).toEqual([line]);
    }
    expect(lines.join('\n')).not.toContain('@');
  });

  it('with write: moves each account to Free and sends its plan; a second run changes nothing', async () => {
    const { trial, staleTrial, lapsing, staleLapsing, live } = await seed();
    const { sent, sinks } = capture();
    const lines: string[] = [];
    const first = await reconcileBacklog({
      sb: postgrestOver(db),
      store,
      sinks,
      at: NOW,
      write: true,
      log: (l) => lines.push(l),
    });
    expect(first.outcomes).toMatchObject({ applied: 4, ignored: 0, failed: 0 });
    const states = new Map((await snapshotOf()).map((r) => [r.id, r.state]));
    for (const id of [trial, staleTrial, lapsing, staleLapsing])
      expect(states.get(id)).toBe('free');
    expect(states.get(live)).toBe('pro_trial');
    expect(sent.map((e) => e.name)).toEqual(Array(4).fill('entitlement.changed'));
    expect(lines.filter((l) => l.startsWith('applied '))).toHaveLength(4);

    const after = await snapshotOf();
    const again = capture();
    const second = await reconcileBacklog({
      sb: postgrestOver(db),
      store,
      sinks: again.sinks,
      at: NOW,
      write: true,
      log: () => undefined,
    });
    expect(second.report.distinctAccounts).toBe(0);
    expect(second.outcomes).toMatchObject({ applied: 0, ignored: 0, failed: 0 });
    expect(await snapshotOf()).toEqual(after);
    expect(again.sent).toEqual([]);
  });

  it('an account that fails is logged and counted, and the others still go', async () => {
    const { trial, lapsing } = await seed();
    const failing: EntitlementStore = {
      ...store,
      load: async (id) => {
        if (id === trial) throw new Error('read failed');
        return store.load(id);
      },
    };
    const lines: string[] = [];
    const summary = await reconcileBacklog({
      sb: postgrestOver(db),
      store: failing,
      sinks: capture().sinks,
      at: NOW,
      write: true,
      log: (l) => lines.push(l),
    });
    expect(summary.outcomes).toMatchObject({ applied: 3, failed: 1 });
    expect(lines).toContain(`failed ${trial} trial_expired: read failed`);
    expect((await snapshotOf()).find((r) => r.id === lapsing)!.state).toBe('free');
  });
});
