/**
 * The dashboard's database calls by round (issue #773), by the page's own export on PGlite with
 * every migration applied: which calls the page waits for before it returns its first screen.
 */
import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NEXT_SINCE,
  adminOver,
  makePaid,
  person,
  scopeWorld,
  sessionOver,
  type Person,
  type ScopeWorld,
} from '../../lib/v2/account/sites-test-support';
import { applyAllMigrations, freshDb } from '../helpers/pglite-migrations';
import { Rounds } from '../helpers/rounds';
import { settled } from '../helpers/settled';

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  rounds: null as unknown as Rounds,
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock('@/lib/v2/rewrite-target', () => ({ reachedByRewrite: async () => true }));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => {
    const session = sessionOver(h.db, h.user);
    return { ...h.rounds.over(session, ''), auth: session.auth } as unknown as SupabaseClient;
  },
}));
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

import DashboardPage from '../../app/dashboard/v2/page';

let w: ScopeWorld;
let nobody: Person;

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

beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
  w = await scopeWorld(h.db);
  await earlierResults();
  nobody = await person(h.db, 'nobody');
}, 300_000);
afterAll(async () => {
  await h.db?.close();
});
beforeEach(() => vi.stubEnv('V2_CHECKS_PUBLIC', '1'));
afterEach(() => vi.unstubAllEnvs());

/** The page asked for by `p`: the round after which it returned, and every round it sent. */
async function open(p: Person) {
  h.user = { id: p.id, email: p.email };
  h.rounds = new Rounds();
  let returned = 0;
  const page = DashboardPage({ searchParams: Promise.resolve({}) }).then((el) => {
    returned = h.rounds.sent.length;
    return el;
  });
  page.catch(() => undefined);
  await h.rounds.drain();
  return { el: await page, returned, sent: h.rounds.sent };
}

async function on(plan: 'agency' | 'pro' | 'free') {
  if (plan !== 'free') return makePaid(h.db, w.accountId, plan);
  await h.db.query(
    `update public.accounts set state = 'free', tier = 'free', current_subscription_id = null,
       state_history = state_history || jsonb_build_array(jsonb_build_object('state', 'free', 'since', ${NEXT_SINCE}))
     where id = $1`,
    [w.accountId],
  );
}

/** The shared account frame's rounds: the caller's seats, then their account and the switcher's list. */
const FRAME = [['seats'], ['accounts', 'accounts']];

describe('the dashboard’s calls by round', () => {
  // The counts the pull request states: a page that reads something new, or waits for something
  // more, changes its row here. The session check (`getUser`) is not counted.
  it.each([
    // Its first screen waits for no fix.
    { plan: 'agency', calls: 34, rounds: 10, returned: 6 },
    // Pro's headline and Free's are chosen from the fixes and their events.
    { plan: 'pro', calls: 34, rounds: 10, returned: 10 },
    { plan: 'free', calls: 33, rounds: 10, returned: 10 },
    { plan: 'no site', calls: 15, rounds: 5, returned: 5 },
  ] as const)(
    '$plan: $calls calls in $rounds rounds, the first screen after $returned',
    async ({ plan, ...expected }) => {
      if (plan !== 'no site') await on(plan);
      const { returned, sent } = await open(plan === 'no site' ? nobody : w.owner);
      expect({ calls: sent.flat().length, rounds: sent.length, returned }).toEqual(expected);
      expect(sent.slice(0, 2)).toEqual(FRAME);
    },
  );

  it('the reads that need only the viewer start beside the account, and the sites’ after their ids', async () => {
    await on('agency');
    const { sent } = await open(w.owner);
    expect(sent[2]).toEqual(['accounts', 'admin audits', 'admin rpc account_slack_last4']);
    expect(sent[3]!.filter((name) => name.startsWith('admin '))).toEqual([]);
    expect(sent[3]).toContain('sites');
    // The next checks are the second of the service role's two reads of `sites`.
    expect(sent[4]!.filter((name) => name === 'admin sites')).toHaveLength(2);
  });

  it('the first screen is returned while the fixes, Slack and the earlier audits are unanswered', async () => {
    await on('agency');
    h.user = { id: w.owner.id, email: w.owner.email };
    h.rounds = new Rounds();
    const late = ['admin site_fixes', 'admin audits', 'admin rpc account_slack_last4'];
    for (const name of late) h.rounds.stuck.add(name);
    const page = DashboardPage({ searchParams: Promise.resolve({}) });
    await h.rounds.drain();
    const el = await page;
    expect(h.rounds.sent.flat().filter((name) => late.includes(name))).toEqual([]);
    h.rounds.stuck.clear();
    await h.rounds.drain();
    const text = renderToStaticMarkup((await settled(el)) as ReactElement);
    expect(text).toContain(w.site1.host);
    expect(text).toContain(w.site2.host);
  });

  it('a developer’s streamed sections hold their seat’s site alone', async () => {
    await on('agency');
    const { el } = await open(w.developer);
    const text = renderToStaticMarkup((await settled(el)) as ReactElement);
    expect(text).toContain(w.site1.host);
    for (const mark of [w.site2.host, w.site2.id, w.site2.check, w.site2.fix])
      expect(text).not.toContain(mark);
  });
});
