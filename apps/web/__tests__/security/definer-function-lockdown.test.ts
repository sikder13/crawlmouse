import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { applyAllMigrations, asRole, freshDb } from '../helpers/pglite-migrations';
import { insertRow, seedWorld, signUp, type World } from '../helpers/v2-check-tables';

/**
 * S-03 (#397): Role-matrix security tests for SECURITY DEFINER functions.
 *
 * Audits all 7 SECURITY DEFINER functions that were executable by `authenticated` before migration
 * 20261217000001_s03_lockdown_usage_counts_definer.sql:
 *   - public.usage_counts(uuid)        -> REVOKED from PUBLIC, anon, authenticated (service_role only)
 *   - public.is_member(uuid)           -> intentionally user-facing; enforces auth.uid() active seat
 *   - public.is_member_for_site(uuid)  -> intentionally user-facing; enforces auth.uid() + site scope
 *   - public.is_member_for_fix(uuid)   -> intentionally user-facing; delegates to is_member_for_site
 *   - public.member_role(uuid)         -> intentionally user-facing; enforces auth.uid() active seat
 *   - public.member_covers_all(uuid)   -> intentionally user-facing; enforces auth.uid() + client_scope_all
 *   - public.is_operator()             -> intentionally user-facing; zero-arg check on operators.user_id
 *
 * Also verifies:
 *   - anon, authenticated, and service_role matrix across all 7 functions + seat_may + usage_events
 *   - signed-in users (owner, scoped seat, other account) cannot read own or another account's
 *     usage_events rows or call usage_counts()
 *   - representative server/Inngest SECURITY DEFINER functions remain denied to anon/authenticated
 *     and callable by service_role
 *   - catalog checks 06-client-functions.sql and 09-definer-search-path.sql return zero findings
 *   - migration is idempotent and its rollback restores pre-migration privileges cleanly
 */

vi.setConfig({ testTimeout: 120_000 });

const REPO_ROOT = resolve(__dirname, '../../../..');
const MIGRATION_SQL = readFileSync(
  resolve(
    REPO_ROOT,
    'infra/supabase/migrations/20261217000001_s03_lockdown_usage_counts_definer.sql',
  ),
  'utf8',
);
const REVERT_SQL = readFileSync(
  resolve(
    REPO_ROOT,
    'infra/supabase/rollbacks/20261217000001_s03_lockdown_usage_counts_definer.revert.sql',
  ),
  'utf8',
);
const CHECK_06_SQL = readFileSync(
  resolve(REPO_ROOT, 'infra/supabase/checks/06-client-functions.sql'),
  'utf8',
);
const CHECK_09_SQL = readFileSync(
  resolve(REPO_ROOT, 'infra/supabase/checks/09-definer-search-path.sql'),
  'utf8',
);

let db: PGlite;
let A: World;
let B: World;
let D: World;
let fixA1: string;
let fixA2: string;
let removedUser: string;
let invitedUser: string;
let operatorUser: string;

beforeAll(async () => {
  db = await freshDb();
  await applyAllMigrations(db);
  A = await seedWorld(db, 's03-a');
  B = await seedWorld(db, 's03-b');
  D = await seedWorld(db, 's03-deleted');
  await db.query(`update public.accounts set deleted_at = now() where id = $1`, [D.accountId]);

  // seedWorld already creates one site_fixes row per site (site1 covered by scopedUserId, site2 not).
  fixA1 = (
    await db.query<{ id: string }>(`select id from public.site_fixes where site_id = $1 limit 1`, [
      A.site1,
    ])
  ).rows[0]!.id;
  fixA2 = (
    await db.query<{ id: string }>(`select id from public.site_fixes where site_id = $1 limit 1`, [
      A.site2,
    ])
  ).rows[0]!.id;

  // Removed and invited seats on A.
  removedUser = await signUp(db, 's03-removed@example.com');
  invitedUser = await signUp(db, 's03-invited@example.com');
  operatorUser = await signUp(db, 's03-operator@example.com');

  await insertRow(db, 'seats', {
    id: randomUUID(),
    account_id: A.accountId,
    user_id: removedUser,
    invited_email: 's03-removed@example.com',
    role: 'developer',
    client_scope_all: true,
    status: 'removed',
    removed_at: '2026-10-20T06:00:00.000Z',
  });
  await insertRow(db, 'seats', {
    id: randomUUID(),
    account_id: A.accountId,
    user_id: invitedUser,
    invited_email: 's03-invited@example.com',
    role: 'developer',
    client_scope_all: true,
    status: 'invited',
  });
  await db.query(`insert into public.operators (user_id) values ($1)`, [operatorUser]);
});

const scalar = async <T>(
  role: 'anon' | 'authenticated' | 'service_role',
  userId: string | null,
  sql: string,
  params: unknown[] = [],
): Promise<T> => {
  const { rows } = await asRole(db, role, userId, (tx) => tx.query<Record<string, T>>(sql, params));
  return Object.values(rows[0]!)[0]!;
};

describe('S-03 catalog privilege audit', () => {
  it('only the 6 intentionally user-facing SECURITY DEFINER helpers, seat_may and account_frame are executable by authenticated; zero by anon', async () => {
    const { rows } = await db.query<{
      signature: string;
      secdef: boolean;
      anon: boolean;
      authed: boolean;
      sr: boolean;
    }>(`
      select
        format('%s.%s(%s)', n.nspname, p.proname, oidvectortypes(p.proargtypes)) as signature,
        p.prosecdef as secdef,
        has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
        has_function_privilege('authenticated', p.oid, 'EXECUTE') as authed,
        has_function_privilege('service_role', p.oid, 'EXECUTE') as sr
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'research', 'partitions')
        and p.oid not in (select objid from pg_depend where deptype = 'e')
        and (has_function_privilege('anon', p.oid, 'EXECUTE')
             or has_function_privilege('authenticated', p.oid, 'EXECUTE'))
      order by signature
    `);

    expect(rows).toEqual([
      {
        signature: 'public.account_frame(uuid)',
        secdef: false,
        anon: false,
        authed: true,
        sr: false,
      },
      { signature: 'public.is_member(uuid)', secdef: true, anon: false, authed: true, sr: true },
      {
        signature: 'public.is_member_for_fix(uuid)',
        secdef: true,
        anon: false,
        authed: true,
        sr: true,
      },
      {
        signature: 'public.is_member_for_site(uuid)',
        secdef: true,
        anon: false,
        authed: true,
        sr: true,
      },
      { signature: 'public.is_operator()', secdef: true, anon: false, authed: true, sr: true },
      {
        signature: 'public.member_covers_all(uuid)',
        secdef: true,
        anon: false,
        authed: true,
        sr: true,
      },
      { signature: 'public.member_role(uuid)', secdef: true, anon: false, authed: true, sr: true },
      {
        signature: 'public.seat_may(uuid, text)',
        secdef: false,
        anon: false,
        authed: true,
        sr: true,
      },
    ]);
  });

  it('catalog checks 06-client-functions.sql and 09-definer-search-path.sql report zero findings', async () => {
    const c06 = await db.query(CHECK_06_SQL);
    const c09 = await db.query(CHECK_09_SQL);
    expect(c06.rows).toEqual([]);
    expect(c09.rows).toEqual([]);
  });
});

describe('S-03 role matrix: anon is denied every function and usage_events', () => {
  it('anon gets permission denied on all 7 SECURITY DEFINER functions, seat_may, and usage_events', async () => {
    const calls: Array<[string, unknown[]]> = [
      [`select * from public.usage_counts($1)`, [A.accountId]],
      [`select public.is_member($1)`, [A.accountId]],
      [`select public.is_member_for_site($1)`, [A.site1]],
      [`select public.is_member_for_fix($1)`, [fixA1]],
      [`select public.member_role($1)`, [A.accountId]],
      [`select public.member_covers_all($1)`, [A.accountId]],
      [`select public.is_operator()`, []],
      [`select public.seat_may($1, 'export_report')`, [A.accountId]],
      [`select 1 from public.usage_events`, []],
    ];
    for (const [sql, params] of calls) {
      await expect(
        asRole(db, 'anon', null, (tx) => tx.query(sql, params)),
        sql,
      ).rejects.toThrow(/permission denied/);
    }
  });
});

describe('S-03 role matrix: authenticated cannot read usage rows or call server-only functions', () => {
  it('authenticated (owner, scoped seat, and cross-account user) cannot execute usage_counts or read usage_events', async () => {
    for (const userId of [A.ownerId, A.scopedUserId, B.ownerId]) {
      await expect(
        asRole(db, 'authenticated', userId, (tx) =>
          tx.query(`select * from public.usage_counts($1)`, [A.accountId]),
        ),
      ).rejects.toThrow(/permission denied/);
      await expect(
        asRole(db, 'authenticated', userId, (tx) =>
          tx.query(`select * from public.usage_events where account_id = $1`, [A.accountId]),
        ),
      ).rejects.toThrow(/permission denied/);
    }
  });

  it('authenticated cannot execute server/Inngest SECURITY DEFINER functions', async () => {
    const deniedCalls: Array<[string, unknown[]]> = [
      [`select public.start_trial_with_ledger($1, '{}'::jsonb, '{}'::jsonb)`, [A.accountId]],
      [`select public.apply_stripe_event('{}'::jsonb)`, []],
      [`select public.prune_rate_limits(10)`, []],
      [`select public.v2_premake_month_partitions('2026-12-01'::date, '2026-12-01'::date)`, []],
    ];
    for (const [sql, params] of deniedCalls) {
      await expect(
        asRole(db, 'authenticated', A.ownerId, (tx) => tx.query(sql, params)),
        sql,
      ).rejects.toThrow(/permission denied/);
    }
  });
});

describe('S-03 role matrix: the 6 intentionally user-facing helpers enforce caller ownership', () => {
  it('is_member, member_role, member_covers_all, and seat_may work for active members and reject outsiders', async () => {
    expect(
      await scalar<boolean>('authenticated', A.ownerId, `select public.is_member($1)`, [
        A.accountId,
      ]),
    ).toBe(true);
    expect(
      await scalar<boolean>('authenticated', A.scopedUserId, `select public.is_member($1)`, [
        A.accountId,
      ]),
    ).toBe(true);
    expect(
      await scalar<boolean>('authenticated', B.ownerId, `select public.is_member($1)`, [
        A.accountId,
      ]),
    ).toBe(false);
    expect(
      await scalar<boolean>('authenticated', removedUser, `select public.is_member($1)`, [
        A.accountId,
      ]),
    ).toBe(false);
    expect(
      await scalar<boolean>('authenticated', invitedUser, `select public.is_member($1)`, [
        A.accountId,
      ]),
    ).toBe(false);
    expect(
      await scalar<boolean>('authenticated', D.ownerId, `select public.is_member($1)`, [
        D.accountId,
      ]),
    ).toBe(false);

    expect(
      await scalar<string | null>('authenticated', A.ownerId, `select public.member_role($1)`, [
        A.accountId,
      ]),
    ).toBe('owner');
    expect(
      await scalar<string | null>(
        'authenticated',
        A.scopedUserId,
        `select public.member_role($1)`,
        [A.accountId],
      ),
    ).toBe('developer');
    expect(
      await scalar<string | null>('authenticated', B.ownerId, `select public.member_role($1)`, [
        A.accountId,
      ]),
    ).toBeNull();
    expect(
      await scalar<string | null>('authenticated', removedUser, `select public.member_role($1)`, [
        A.accountId,
      ]),
    ).toBeNull();

    expect(
      await scalar<boolean>('authenticated', A.ownerId, `select public.member_covers_all($1)`, [
        A.accountId,
      ]),
    ).toBe(true);
    expect(
      await scalar<boolean>(
        'authenticated',
        A.scopedUserId,
        `select public.member_covers_all($1)`,
        [A.accountId],
      ),
    ).toBe(false);
    expect(
      await scalar<boolean>('authenticated', B.ownerId, `select public.member_covers_all($1)`, [
        A.accountId,
      ]),
    ).toBe(false);

    expect(
      await scalar<boolean>(
        'authenticated',
        A.ownerId,
        `select public.seat_may($1, 'export_report')`,
        [A.accountId],
      ),
    ).toBe(true);
    expect(
      await scalar<boolean>(
        'authenticated',
        B.ownerId,
        `select public.seat_may($1, 'export_report')`,
        [A.accountId],
      ),
    ).toBe(false);
  });

  it('is_member_for_site and is_member_for_fix enforce account and scoped-seat boundaries', async () => {
    expect(
      await scalar<boolean>('authenticated', A.ownerId, `select public.is_member_for_site($1)`, [
        A.site1,
      ]),
    ).toBe(true);
    expect(
      await scalar<boolean>('authenticated', A.ownerId, `select public.is_member_for_site($1)`, [
        A.site2,
      ]),
    ).toBe(true);
    expect(
      await scalar<boolean>(
        'authenticated',
        A.scopedUserId,
        `select public.is_member_for_site($1)`,
        [A.site1],
      ),
    ).toBe(true);
    expect(
      await scalar<boolean>(
        'authenticated',
        A.scopedUserId,
        `select public.is_member_for_site($1)`,
        [A.site2],
      ),
    ).toBe(false);
    expect(
      await scalar<boolean>('authenticated', B.ownerId, `select public.is_member_for_site($1)`, [
        A.site1,
      ]),
    ).toBe(false);

    expect(
      await scalar<boolean>('authenticated', A.ownerId, `select public.is_member_for_fix($1)`, [
        fixA1,
      ]),
    ).toBe(true);
    expect(
      await scalar<boolean>('authenticated', A.ownerId, `select public.is_member_for_fix($1)`, [
        fixA2,
      ]),
    ).toBe(true);
    expect(
      await scalar<boolean>(
        'authenticated',
        A.scopedUserId,
        `select public.is_member_for_fix($1)`,
        [fixA1],
      ),
    ).toBe(true);
    expect(
      await scalar<boolean>(
        'authenticated',
        A.scopedUserId,
        `select public.is_member_for_fix($1)`,
        [fixA2],
      ),
    ).toBe(false);
    expect(
      await scalar<boolean>('authenticated', B.ownerId, `select public.is_member_for_fix($1)`, [
        fixA1,
      ]),
    ).toBe(false);
    expect(
      await scalar<boolean>('authenticated', removedUser, `select public.is_member_for_fix($1)`, [
        fixA1,
      ]),
    ).toBe(false);
  });

  it('is_operator returns true only for a user in public.operators', async () => {
    expect(
      await scalar<boolean>('authenticated', operatorUser, `select public.is_operator()`),
    ).toBe(true);
    expect(await scalar<boolean>('authenticated', A.ownerId, `select public.is_operator()`)).toBe(
      false,
    );
    expect(await scalar<boolean>('authenticated', B.ownerId, `select public.is_operator()`)).toBe(
      false,
    );
  });

  it('RLS-backed app flows (accounts, seats, sites, checks) still work for authenticated members', async () => {
    const sites = await asRole(db, 'authenticated', A.scopedUserId, (tx) =>
      tx.query<{ id: string }>(`select id from public.sites order by id`),
    );
    expect(sites.rows.map((r) => r.id)).toEqual([A.site1]);

    const accounts = await asRole(db, 'authenticated', A.ownerId, (tx) =>
      tx.query<{ id: string }>(`select id from public.accounts where id = $1`, [A.accountId]),
    );
    expect(accounts.rows.map((r) => r.id)).toEqual([A.accountId]);
  });
});

describe('S-03 role matrix: service_role flows (app server & Inngest jobs) still work', () => {
  it('service_role can read usage_events directly, call usage_counts, and run maintenance RPCs', async () => {
    const direct = await asRole(db, 'service_role', null, (tx) =>
      tx.query<{ n: number }>(
        `select count(*)::int as n from public.usage_events where account_id = $1`,
        [A.accountId],
      ),
    );
    expect(direct.rows[0]!.n).toBeGreaterThanOrEqual(2);

    const uc = await asRole(db, 'service_role', null, (tx) =>
      tx.query(`select * from public.usage_counts($1)`, [A.accountId]),
    );
    expect(uc.rows).toEqual([]);

    const pruned = await asRole(db, 'service_role', null, (tx) =>
      tx.query<{ n: number }>(`select public.prune_rate_limits(10)::int as n`),
    );
    expect(pruned.rows[0]!.n).toBeGreaterThanOrEqual(0);
  });
});

describe('S-03 migration idempotency and rollback control', () => {
  it('re-applying the forward migration is idempotent, revert restores authenticated EXECUTE, and re-applying locks it down again', async () => {
    const d = await freshDb();
    await applyAllMigrations(d);
    const w = await seedWorld(d, 's03-revert');

    // Re-apply forward migration (idempotency check)
    await d.exec(MIGRATION_SQL);
    await expect(
      asRole(d, 'authenticated', w.ownerId, (tx) =>
        tx.query(`select * from public.usage_counts($1)`, [w.accountId]),
      ),
    ).rejects.toThrow(/permission denied/);

    // Apply rollback: authenticated can execute usage_counts again
    await d.exec(REVERT_SQL);
    const restored = await asRole(d, 'authenticated', w.ownerId, (tx) =>
      tx.query<{ kind: string; events: number }>(
        `select kind, events::int as events from public.usage_counts($1)`,
        [w.accountId],
      ),
    );
    expect(restored.rows).toEqual([{ kind: 'check_finished', events: 2 }]);

    // Re-apply forward migration: locked down again and check 06 passes
    await d.exec(MIGRATION_SQL);
    await expect(
      asRole(d, 'authenticated', w.ownerId, (tx) =>
        tx.query(`select * from public.usage_counts($1)`, [w.accountId]),
      ),
    ).rejects.toThrow(/permission denied/);
    expect((await d.query(CHECK_06_SQL)).rows).toEqual([]);
  });
});
