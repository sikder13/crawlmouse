/**
 * What the account pages ask of the database with V2_ACCOUNT_FRAME_FN off and on, by round
 * (`helpers/rounds.ts`): the pages' own exports on PGlite with every migration applied, each as one
 * request, so React's per-request `cache()` runs. The session check (`getUser`) is not counted, nor
 * is what a layout reads.
 */
import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  adminOver,
  makePaid,
  scopeWorld,
  sessionOver,
  type Person,
  type ScopeWorld,
} from '../../lib/v2/account/sites-test-support';
import { applyAllMigrations, freshDb } from '../helpers/pglite-migrations';
import { inRequest } from '../helpers/request-scope';
import { Rounds } from '../helpers/rounds';
import { settled } from '../helpers/settled';

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  chosen: null as string | null,
  rounds: null as unknown as Rounds,
}));

vi.mock('server-only', () => ({}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  cache: (await import('../helpers/request-scope')).cache,
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'cm_account' && h.chosen !== null ? { name, value: h.chosen } : undefined,
  }),
  headers: async () => new Headers(),
}));
vi.mock('@/lib/v2/rewrite-target', () => ({ reachedByRewrite: async () => true }));
vi.mock('@/lib/supabase/server', async () => {
  const { cache } = await import('../helpers/request-scope');
  return {
    // One client a request, as the live one: what is kept for a client is kept for the request.
    supabaseServer: cache(async () => {
      const session = sessionOver(h.db, h.user);
      return { ...h.rounds.over(session, ''), auth: session.auth } as unknown as SupabaseClient;
    }),
  };
});
/** A query that takes any filter and finds no row: the stand-in has no `or`, which `audits` is read with. */
const noRows = (): object =>
  new Proxy(
    {},
    {
      get: (_t, prop) =>
        prop === 'then'
          ? (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok)
          : () => noRows(),
    },
  );
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const admin = adminOver(h.db);
    return h.rounds.over(
      {
        from: (table: string) => (table === 'audits' ? noRows() : admin.from(table)),
        rpc: admin.rpc.bind(admin),
      } as unknown as SupabaseClient,
      'admin ',
    );
  },
}));

import SettingsPage from '../../app/(account)/settings/page';
import AlertsPage from '../../app/alerts/(list)/page';
import DashboardPage from '../../app/dashboard/v2/page';
import SeatsPage from '../../app/seats/page';
import SitePage from '../../app/sites/[id]/page';

let w: ScopeWorld;

/** An earlier result for each checked site, so the dashboard is past its first run. */
async function earlierResults(): Promise<void> {
  // Every column but the generated ones, which take no value.
  const { rows } = await h.db.query<{ name: string }>(
    `select quote_ident(column_name) as name from information_schema.columns
      where table_schema = 'public' and table_name = 'checks' and is_generated = 'NEVER'`,
  );
  const columns = rows.map((r) => r.name);
  await h.db.query(
    `insert into public.checks (${columns.join(', ')})
     select ${columns.map((c) => `e.${c}`).join(', ')}
       from public.checks c, jsonb_populate_record(null::public.checks,
              to_jsonb(c) || jsonb_build_object(
                'id', gen_random_uuid(),
                'queued_at', c.queued_at - interval '7 days',
                'started_at', c.started_at - interval '7 days',
                'finished_at', c.finished_at - interval '7 days')) e
      where c.site_id = any($1)`,
    [[w.site1.id, w.site2.id]],
  );
}

/**
 * Two managers invited a millisecond apart, the first at a time whose last digit is a zero: the
 * frame's JSON leaves that zero out (`.69`) and the read of the table writes it (`.690`).
 */
async function invitedTogether(): Promise<void> {
  for (const [person, ms] of [
    [w.manager, 690],
    [w.leaver, 691],
  ] as const)
    await h.db.query(
      `update public.seats
          set created_at = date_trunc('second', created_at) - interval '1 second' + $3 * interval '1 ms'
        where account_id = $1 and user_id = $2`,
      [w.accountId, person.id, ms],
    );
}

beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
  w = await scopeWorld(h.db);
  await invitedTogether();
  await earlierResults();
}, 300_000);
afterAll(async () => {
  await h.db?.close();
});
beforeEach(() => {
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  // One clock for the requests compared; the database keeps its own.
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60_000 });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const none = Promise.resolve({});
const PAGES = {
  settings: () => (SettingsPage as (p: object) => Promise<unknown>)({ searchParams: none }),
  seats: () => SeatsPage({ searchParams: none }),
  dashboard: () => DashboardPage({ searchParams: none }),
  alerts: () => AlertsPage({ searchParams: none }),
  site: () => SitePage({ params: Promise.resolve({ id: w.site1.id }), searchParams: none }),
};

/** `page` as one request of `p`'s: its elements once all has streamed, and every round it sent. */
async function open(page: keyof typeof PAGES, frame: '' | '1', p: Person = w.owner) {
  vi.stubEnv('V2_ACCOUNT_FRAME_FN', frame);
  h.user = { id: p.id, email: p.email };
  h.chosen = w.accountId;
  h.rounds = new Rounds();
  const { rounds } = h;
  let returned = 0;
  const rendered = inRequest(async () => {
    const el = await PAGES[page]();
    returned = rounds.sent.length;
    return settled(el);
  });
  rendered.catch(() => undefined);
  await rounds.drain();
  const { sent } = rounds;
  // A page may refuse this role: then both must refuse it alike.
  const el = await rendered.catch((e: { digest?: string }) => ({ refused: e.digest ?? String(e) }));
  return { el, sent, counts: { calls: sent.flat().length, rounds: sent.length, returned } };
}

const admin = (names: readonly string[]) => names.filter((n) => n.startsWith('admin ')).sort();

describe.each(['agency', 'pro'] as const)('on %s, with the switch off and on', (plan) => {
  beforeAll(async () => {
    await makePaid(h.db, w.accountId, plan);
    // The account's default alert rules are written on a first visit.
    await h.db.query('select public.seed_default_alert_rules($1)', [w.accountId]);
  });

  // `returned` is the round after which the page returned: the rest is streamed. A page that reads
  // something new, or waits for something more, changes its row here.
  it.each([
    ['settings', [20, 7, 7], [12, 3, 3]],
    ['seats', [24, 7, 7], [16, 4, 4]],
    // Agency's first screen waits for no fix; Pro's headline is chosen from them (issue #773).
    ['dashboard', [27, 7, plan === 'agency' ? 5 : 7], [19, 4, plan === 'agency' ? 2 : 4]],
    ['alerts', [26, 9, 9], [18, 6, 6]],
    ['site', [36, 16, 16], [28, 13, 13]],
  ] as const)('%s: calls, rounds and the round it returned after', async (page, off, on) => {
    const row = ([calls, rounds, returned]: readonly [number, number, number]) => ({
      calls,
      rounds,
      returned,
    });
    const [apart, framed] = [await open(page, ''), await open(page, '1')];
    expect(apart.counts).toEqual(row(off));
    expect(framed.counts).toEqual(row(on));
    expect(framed.sent.flat().filter((n) => n === 'rpc account_frame')).toHaveLength(1);
    // The service role is asked for nothing it was not asked for before.
    expect(admin(framed.sent.flat())).toEqual(admin(apart.sent.flat()));
  });

  it('every page draws the same, all that it streams included, for the owner and a developer', async () => {
    for (const p of [w.owner, w.developer])
      for (const page of Object.keys(PAGES) as (keyof typeof PAGES)[]) {
        const [apart, framed] = [await open(page, '', p), await open(page, '1', p)];
        expect(framed.el, `${page} for ${p.email}`).toEqual(apart.el);
        if (p === w.owner) expect(framed.el).not.toHaveProperty('refused');
      }
  });
});

it('the dashboard asks for nothing beside the frame, and for all else once it has answered', async () => {
  const { sent } = await open('dashboard', '1');
  expect(sent[0]).toEqual(['rpc account_frame']);
  // The dashboard's own reads, the account's and the sites', together.
  for (const name of ['admin audits', 'admin rpc account_slack_last4', 'api_keys', 'admin checks'])
    expect(sent[1]).toContain(name);
  h.rounds = new Rounds();
  h.rounds.stuck.add('rpc account_frame');
  const page = inRequest(PAGES.dashboard);
  await h.rounds.drain();
  expect(h.rounds.sent).toEqual([]);
  h.rounds.stuck.clear();
  await h.rounds.drain();
  await page;
});
