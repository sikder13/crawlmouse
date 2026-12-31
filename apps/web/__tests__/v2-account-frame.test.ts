/**
 * `account_frame` (migration 20261230000002): the caller's seats and account in one call. Run on PGlite
 * with every migration applied, as `authenticated` with each person's id, so row security and column
 * grants decide. What it returns is held against the selects it stands in for, run as the same person.
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadAccountDataset, startAccountDataset } from '../lib/v2/account/dataset';
import { readFrame, readHeldAccount, settledRules } from '../lib/v2/account/frame';
import { loadSettingsDataset } from '../lib/v2/account/settings-dataset';
import {
  addSeat,
  keptSite,
  makePaid,
  person,
  removeSeat,
  scopeWorld,
  type Person,
  type ScopeWorld,
} from '../lib/v2/account/sites-test-support';
import { readViewer } from '../lib/v2/account/viewer-read';
import { supabaseCheckReader } from '../lib/v2/pipeline/load';
import { pgliteCheckReader } from '../lib/v2/pipeline/test-support/pglite';
import { catalogSnapshot } from './helpers/catalog-snapshot';
import {
  applyAllMigrations,
  asRole,
  freshDb,
  readMigration,
  readRollback,
} from './helpers/pglite-migrations';
import { postgrestOver, type Call } from './helpers/postgrest-pglite';

const MIGRATION = '20261230000002_account_frame_function.sql';
const ROLLBACK = '20261230000002_account_frame_function.revert.sql';

type Row = Record<string, unknown>;
interface Frame {
  seats: Row[];
  account: Row | null;
  member_role?: string;
  account_seats?: Row[];
  seat_sites?: Row[];
  site_ids?: string[];
  alert_rules?: Row[];
  subscription?: Row | null;
}

let db: PGlite;
let w: ScopeWorld;
/** A person with one account of their own and no seat elsewhere. */
let solo: Person;
let soloSite: string;

beforeAll(async () => {
  db = await freshDb();
  await applyAllMigrations(db);
  w = await scopeWorld(db);
  await subscribed(w.accountId);
  await db.query(`select public.seed_default_alert_rules($1)`, [w.accountId]);
  await db.query(`update public.accounts set card_last4 = '4242' where id = $1`, [w.accountId]);
  await keptSite(db, w.accountId, { removed_at: '2026-12-01T00:00:00Z' });
  solo = await person(db, 'solo');
  await makePaid(db, solo.accountId, 'pro');
  await subscribed(solo.accountId);
  soloSite = (await keptSite(db, solo.accountId)).id;
}, 300_000);
afterAll(async () => {
  await db?.close();
});

async function subscribed(accountId: string): Promise<void> {
  const id = `sub_${randomUUID().slice(0, 8)}`;
  await db.query(
    `insert into public.subscriptions (id, account_id, status, plan, interval, current_period_end)
     values ($1, $2, 'active', (select tier from public.accounts where id = $2), 'month', '2027-01-20T10:11:12.123456Z')`,
    [id, accountId],
  );
  await db.query(`update public.accounts set current_subscription_id = $2 where id = $1`, [
    accountId,
    id,
  ]);
}

async function frameOf(userId: string | null, chosen: string | null = null): Promise<Frame> {
  const { rows } = await asRole(db, 'authenticated', userId, (tx) =>
    tx.query<{ f: Frame }>('select public.account_frame($1) as f', [chosen]),
  );
  return rows[0]!.f;
}

const byText = (rows: readonly unknown[]) => rows.map((r) => JSON.stringify(r)).sort();
const ids = (rows: readonly Row[] | undefined) => rows!.map((r) => r.id).sort();

/** The selects of viewer-read.ts, dataset.ts and settings-dataset.ts, answered as PostgREST does. */
async function separately(userId: string, account: string) {
  const all = async (sql: string, params: unknown[]) => {
    const { rows } = await asRole(db, 'authenticated', userId, (tx) =>
      tx.query<{ r: Row[] }>(
        `select coalesce(json_agg(x), '[]'::json)::jsonb as r from (${sql}) x`,
        params,
      ),
    );
    return rows[0]!.r;
  };
  const accounts = await all(
    `select id, kind, name, state, tier, past_due_tier, past_due_since, trial_variant, trial_ends_at,
            trial_used_at, timezone, seat_limit, site_limit, competitor_limit, state_history,
            email_change_notes, email_trial_reminder, current_subscription_id
       from public.accounts where id = $1 and deleted_at is null`,
    [account],
  );
  const role = await all('select public.member_role($1) as role', [account]);
  return {
    seats: await all(
      `select id, account_id, role, theme from public.seats where user_id = $1 and status = 'active'`,
      [userId],
    ),
    account: accounts[0] ?? null,
    member_role: role[0]!.role,
    account_seats: await all(
      `select id, account_id, user_id, invited_email, name, role, status, alert_channels, theme,
              created_at, accepted_at, client_scope_all
         from public.seats where account_id = $1 and not (status = 'removed')`,
      [account],
    ),
    seat_sites: await all(`select seat_id, site_id from public.seat_sites where account_id = $1`, [
      account,
    ]),
    site_ids: (
      await all(`select id from public.sites where account_id = $1 and removed_at is null`, [
        account,
      ])
    ).map((r) => r.id),
    alert_rules: await all(
      `select id, account_id, site_id, kind, enabled, threshold_points, channels, last_fired_at,
              last_fired_check_id
         from public.alert_rules where account_id = $1 and site_id is null`,
      [account],
    ),
    subscription:
      (
        await all(
          `select id, status, interval, current_period_end, cancel_at_period_end
             from public.subscriptions where id = $1`,
          [accounts[0]?.current_subscription_id ?? null],
        )
      )[0] ?? null,
  };
}

const LISTS = ['seats', 'account_seats', 'seat_sites', 'site_ids', 'alert_rules'] as const;

describe('account_frame returns what the caller’s own selects return', () => {
  const people: [string, () => string][] = [
    ['the owner', () => w.owner.id],
    ['an account manager', () => w.manager.id],
    ['a developer whose seat covers one site', () => w.developer.id],
  ];

  it.each(people)('for %s, field by field', async (_who, id) => {
    const frame = await frameOf(id(), w.accountId);
    const apart = await separately(id(), w.accountId);
    expect(Object.keys(frame).sort()).toEqual(Object.keys(apart).sort());
    for (const key of LISTS) expect(byText(frame[key]!), key).toEqual(byText(apart[key]));
    expect(frame.account).toEqual(apart.account);
    expect(frame.member_role).toBe(apart.member_role);
    expect(frame.subscription).toEqual(apart.subscription);
    // Not equal because both are empty.
    expect(frame.account!.id).toBe(w.accountId);
    expect(frame.subscription).toMatchObject({ status: 'active' });
    expect(frame.alert_rules).toHaveLength(6);
  });

  it('each role gets its own role, seats and sites', async () => {
    const [owner, manager, developer] = [
      await frameOf(w.owner.id, w.accountId),
      await frameOf(w.manager.id, w.accountId),
      await frameOf(w.developer.id, w.accountId),
    ];
    expect([owner, manager, developer].map((f) => f.member_role)).toEqual([
      'owner',
      'account_manager',
      'developer',
    ]);
    const both = [w.site1.id, w.site2.id].sort();
    expect([...owner.site_ids!].sort()).toEqual(both);
    expect([...manager.site_ids!].sort()).toEqual(both);
    expect(developer.site_ids).toEqual([w.site1.id]);
    // The scoped seat reads its own seat and the owner's, and its own scope row alone.
    expect(ids(developer.account_seats)).toEqual([w.owner.seatId, w.developerSeat].sort());
    expect(developer.seat_sites).toEqual([{ seat_id: w.developerSeat, site_id: w.site1.id }]);
    expect(owner.account_seats!.length).toBeGreaterThan(2);
    expect(JSON.stringify(developer)).not.toContain(w.site2.id);
    expect(JSON.stringify(developer)).not.toContain(w.manager.email);
  });

  it('holds no card digit, for the owner either', async () => {
    const text = JSON.stringify(await frameOf(w.owner.id, w.accountId));
    expect(text).not.toContain('4242');
    expect(text).not.toContain('card_last4');
  });

  // The columns the code asks for, taken from the requests it sends rather than written out again.
  it('names the columns the viewer and the two loaders select, no more and no fewer', async () => {
    const log: Call[][] = [];
    const session = postgrestOver(db, { as: { userId: w.owner.id }, log });
    const admin = postgrestOver(db);
    const deps = { session, admin, records: pgliteCheckReader(db) };
    const now = new Date(Date.now() + 60_000);
    await readViewer({ session, admin, now: () => now }, w.owner, w.accountId);
    await loadAccountDataset(deps, w.accountId, now);
    await loadSettingsDataset(deps, w.accountId, now);
    const columns = (table: string, has: (calls: Call[]) => boolean = () => true) =>
      [
        ...new Set(
          log
            .filter((calls) => calls[0]![1] === table && has(calls))
            .flatMap((calls) => String(calls.find((c) => c[0] === 'select')![1]).split(', ')),
        ),
      ].sort();
    const filters = (name: string) => (calls: Call[]) => calls.some((c) => c[1] === name);
    const frame = await frameOf(w.owner.id, w.accountId);
    const keys = (row: unknown) => Object.keys(row as Row).sort();
    expect(keys(frame.account)).toEqual(columns('accounts'));
    expect(keys(frame.seats[0])).toEqual(columns('seats', filters('user_id')));
    expect(keys(frame.account_seats![0])).toEqual(
      columns('seats', (calls) => !filters('user_id')(calls)),
    );
    expect(keys(frame.seat_sites![0])).toEqual(columns('seat_sites'));
    expect(keys(frame.alert_rules![0])).toEqual(columns('alert_rules'));
    expect(keys(frame.subscription)).toEqual(columns('subscriptions'));
    expect(columns('sites')).toEqual(['id']);
  });
});

describe('account_frame, by whose account it is', () => {
  const alone = (f: Frame) => expect(Object.keys(f).sort()).toEqual(['account', 'seats']);

  it('one seat: its account, whatever account is named', async () => {
    for (const chosen of [null, solo.accountId, w.accountId, randomUUID()]) {
      const frame = await frameOf(solo.id, chosen);
      expect(frame.account!.id, String(chosen)).toBe(solo.accountId);
      expect(frame.site_ids).toEqual([soloSite]);
    }
  });

  it('several seats: the one named, else the seats alone for the app to choose among', async () => {
    const both = await frameOf(w.manager.id);
    alone(both);
    expect(both.account).toBeNull();
    expect(both.seats.map((s) => s.account_id).sort()).toEqual(
      [w.manager.accountId, w.accountId].sort(),
    );
    expect((await frameOf(w.manager.id, w.manager.accountId)).account!.id).toBe(
      w.manager.accountId,
    );
    expect((await frameOf(w.manager.id, w.accountId)).account!.id).toBe(w.accountId);
    alone(await frameOf(w.manager.id, solo.accountId));
  });

  it('a member of another account who names this one gets nothing of it', async () => {
    for (const who of [w.stranger, w.removed]) {
      const frame = await frameOf(who.id, w.accountId);
      expect(frame.account!.id).toBe(who.accountId);
      const text = JSON.stringify(frame);
      for (const theirs of [w.accountId, w.site1.id, w.site2.id, w.owner.id, w.owner.email])
        expect(text).not.toContain(theirs);
    }
  });

  it('no active seat, no such user, and no user: no seat and no account', async () => {
    const gone = await person(db, 'gone');
    await removeSeat(db, gone.seatId);
    for (const id of [gone.id, randomUUID(), null])
      expect(await frameOf(id, w.accountId)).toEqual({ seats: [], account: null });
  });

  it('an account marked for deletion, or deleted, is no longer in it', async () => {
    for (const mark of [
      `deletion_confirmed_at = now(), purge_after = now() + interval '30 days'`,
      `deleted_at = now()`,
    ]) {
      const ending = await person(db, 'ending');
      expect((await frameOf(ending.id)).account!.id).toBe(ending.accountId);
      await db.query(`update public.accounts set ${mark} where id = $1`, [ending.accountId]);
      expect(await frameOf(ending.id, ending.accountId)).toEqual({ seats: [], account: null });
    }
  });
});

describe('who may call it, and how it is defined', () => {
  it('anon may not', async () => {
    await expect(
      asRole(db, 'anon', null, (tx) => tx.query('select public.account_frame(null)')),
    ).rejects.toThrow(/permission denied for function account_frame/);
  });

  it('authenticated alone may; it runs as the caller, reads only, and pins its search path', async () => {
    const { rows } = await db.query(
      `select p.prosecdef as definer, p.provolatile as volatility, p.proconfig as config,
              (select array_agg(distinct coalesce(r.rolname, 'PUBLIC') order by coalesce(r.rolname, 'PUBLIC'))
                 from aclexplode(p.proacl) a left join pg_roles r on r.oid = a.grantee) as grantees
         from pg_proc p where p.oid = 'public.account_frame(uuid)'::regprocedure`,
    );
    expect(rows).toEqual([
      {
        definer: false,
        volatility: 's',
        config: ['search_path=pg_catalog, pg_temp'],
        grantees: ['authenticated', 'postgres'],
      },
    ]);
  });

  it('applies twice without a change, and its rollback leaves the database without it', async () => {
    const before = await catalogSnapshot(db);
    await db.exec(readRollback(ROLLBACK));
    const { rows } = await db.query(
      `select 1 from pg_proc where proname = 'account_frame' and pronamespace = 'public'::regnamespace`,
    );
    expect(rows).toEqual([]);
    const without = await catalogSnapshot(db);
    await db.exec(readRollback(ROLLBACK));
    expect(await catalogSnapshot(db)).toEqual(without);
    for (let run = 0; run < 2; run++) {
      await db.exec(readMigration(MIGRATION));
      expect(await catalogSnapshot(db)).toEqual(before);
    }
  });
});

describe('the frame’s reader', () => {
  const session = (p: Person, log?: Call[][]) =>
    postgrestOver(db, { as: { userId: p.id }, ...(log ? { log } : {}) });

  it('an account the caller does not sit on is null, and not their own account instead', async () => {
    expect(await readHeldAccount(session(solo), w.accountId)).toBeNull();
    expect((await readHeldAccount(session(solo), solo.accountId))?.member_role).toBe('owner');
    const deps = {
      session: session(solo),
      admin: postgrestOver(db),
      records: pgliteCheckReader(db),
    };
    for (const load of [loadAccountDataset, loadSettingsDataset])
      await expect(load({ ...deps, frame: null }, w.accountId, new Date())).rejects.toThrow(
        `no account ${w.accountId}`,
      );
  });

  it('with the frame still being read nothing else is, and its failure is every part’s', async () => {
    const log: Call[][] = [];
    const begin = (frame: ReturnType<typeof readHeldAccount>) =>
      startAccountDataset(
        {
          session: session(w.owner, log),
          admin: postgrestOver(db, { log }),
          records: supabaseCheckReader(postgrestOver(db, { log })),
          frame,
        },
        w.accountId,
        new Date(),
      );
    let fail = (_: Error) => {};
    const load = begin(new Promise((_, no) => (fail = no)));
    await new Promise((r) => setTimeout(r, 20));
    expect(log).toEqual([]);
    fail(new Error('account_frame failed: gone'));
    for (const part of [load.siteIds, load.sites, load.first, load.whole])
      await expect(part).rejects.toThrow('account_frame failed: gone');
    await expect(begin(Promise.resolve(null)).whole).rejects.toThrow(`no account ${w.accountId}`);
    expect(log).toEqual([]);
  });

  it('a failed call is thrown, and so is an answer without a column', async () => {
    const answering = (answer: object) => ({ rpc: async () => answer }) as never;
    await expect(
      readFrame(answering({ data: null, error: { message: 'gone' } }), null),
    ).rejects.toThrow('account_frame failed: gone');
    const short = { ...(await frameOf(w.owner.id, w.accountId)).account! };
    delete short.tier;
    await expect(
      readFrame(
        answering({ data: { ...(await frameOf(w.owner.id)), account: short }, error: null }),
        null,
      ),
    ).rejects.toThrow(/no column tier/);
  });

  it('rules are taken from it only when every default kind is stored', async () => {
    const held = (await readHeldAccount(session(w.owner), w.accountId))!;
    expect(settledRules(held)).toHaveLength(6);
    expect(settledRules({ ...held, alert_rules: held.alert_rules.slice(1) })).toBeNull();
    expect(settledRules((await readHeldAccount(session(solo), solo.accountId))!)).toBeNull();
  });

  it('the viewer is the same person, seat and account with it as without, whoever asks', async () => {
    const now = () => new Date('2026-12-30T12:00:00Z');
    const landing = await person(db, 'landing');
    const agency = randomUUID();
    // A person whose own account holds no site and who owns an agency lands in the agency (F-105).
    await db.query(
      `insert into public.accounts (id, kind, name, state, tier, seat_limit, site_limit, state_history, current_subscription_id)
       select $1, 'agency', 'Second', state, tier, seat_limit, site_limit, state_history, 'sub_second'
         from public.accounts where id = $2`,
      [agency, solo.accountId],
    );
    await db.query(
      `insert into public.seats (account_id, user_id, invited_email, role, status, accepted_at)
       values ($1, $2, $3, 'owner', 'active', now())`,
      [agency, landing.id, landing.email],
    );
    const extra = await person(db, 'extra');
    await addSeat(db, solo.accountId, extra, 'developer', [soloSite]);
    const nobody = await person(db, 'nobody');
    await removeSeat(db, nobody.seatId);
    const asks: [Person, string | null][] = [
      [solo, null],
      [w.owner, w.accountId],
      [w.manager, null],
      [w.manager, w.accountId],
      [w.manager, solo.accountId],
      [w.developer, w.accountId],
      [landing, null],
      [extra, null],
      [extra, solo.accountId],
      [nobody, null],
      [nobody, w.accountId],
    ];
    for (const [who, chosen] of asks) {
      const deps = { session: session(who), admin: postgrestOver(db), now };
      const apart = await readViewer(deps, who, chosen);
      const framed = await readViewer(
        { ...deps, frame: (account) => readFrame(deps.session, account) },
        who,
        chosen,
      );
      expect(framed, `${who.email} ${chosen}`).toEqual(apart);
    }
    const landed = await readViewer(
      { session: session(landing), admin: postgrestOver(db), now },
      landing,
    );
    expect(landed).toMatchObject({ viewer: { account: { id: agency } } });
  });

  it('a person with no seat is refused after the one call, and nothing else is read', async () => {
    const out = await person(db, 'out');
    await removeSeat(db, out.seatId);
    const log: Call[][] = [];
    const s = session(out, log);
    const admin = postgrestOver(db, { log });
    const found = await readViewer(
      { session: s, admin, now: () => new Date(), frame: (account) => readFrame(s, account) },
      out,
    );
    expect(found).toEqual({ kind: 'no_account', userId: out.id });
    expect(log).toEqual([[['rpc', 'account_frame', { p_chosen: null }]]]);
  });
});
