/**
 * The viewer (CC-26b D2): what the signed-in screens and routes know about the caller. Run on
 * PGlite with every migration applied, through the PostgREST stand-in as the caller
 * (`authenticated`, so row security and column grants apply) and as the service role.
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GATES } from '../../entitlement-v2';
import { applyAllMigrations, freshDb } from '../../../__tests__/helpers/pglite-migrations';
import { postgrestOver, type Call } from '../../../__tests__/helpers/postgrest-pglite';
import {
  insertRow,
  personalAccount,
  ROWS,
  signUp,
} from '../../../__tests__/helpers/v2-check-tables';
import { ACCOUNT_COOKIE, accountCookie, chosenAccount, chosenInHeader } from './viewer-cookie';
import { readEntitlement, readViewer, type ViewerResult } from './viewer-read';

let db: PGlite;
const NOW = new Date('2026-11-10T12:00:00.000Z');

// Closed when the file ends: a PGlite holds its memory outside the JS heap until then.
afterAll(async () => {
  await db?.close();
});

beforeAll(async () => {
  db = await freshDb();
  await applyAllMigrations(db);
}, 300_000);

interface Person {
  userId: string;
  email: string;
}

async function person(tag: string): Promise<Person> {
  const email = `${tag}-${randomUUID().slice(0, 8)}@example.com`;
  return { userId: await signUp(db, email), email };
}

const read = (
  p: Person,
  now = NOW,
  chosen: string | null = null,
  log?: Call[][],
): Promise<ViewerResult> =>
  readViewer(
    {
      session: postgrestOver(db, { as: { userId: p.userId }, ...(log ? { log } : {}) }),
      admin: postgrestOver(db, log ? { log } : {}),
      now: () => now,
    },
    { id: p.userId, email: p.email },
    chosen,
  );

async function addSeat(
  accountId: string,
  p: Person,
  role: 'account_manager' | 'developer',
  status: 'active' | 'removed' = 'active',
): Promise<string> {
  const id = randomUUID();
  await db.query(
    `insert into public.seats (id, account_id, user_id, invited_email, role, status, accepted_at, removed_at)
     values ($1, $2, $3, $4, $5, $6, now(), case when $6 = 'removed' then now() end)`,
    [id, accountId, p.userId, p.email, role, status],
  );
  return id;
}

/** Every string the result holds, at any depth. */
function strings(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  if (v instanceof Date) return [v.toISOString()];
  if (Array.isArray(v)) return v.flatMap(strings);
  if (v !== null && typeof v === 'object') return Object.values(v).flatMap(strings);
  return [];
}

describe('readViewer', () => {
  it('reads the owner of a new Free account: its account, owner seat, tier and limits', async () => {
    const owner = await person('owner');
    const { accountId, seatId } = await personalAccount(db, owner.userId);
    const r = await read(owner);
    expect(r.kind).toBe('viewer');
    if (r.kind !== 'viewer') return;
    expect(r.viewer.userId).toBe(owner.userId);
    expect(r.viewer.email).toBe(owner.email);
    expect(r.viewer.seat).toEqual({ id: seatId, role: 'owner', theme: 'system' });
    expect(r.viewer.account.id).toBe(accountId);
    expect(r.viewer.account.state).toBe('free');
    expect(r.viewer.tier).toBe('free');
    expect(r.viewer.gates).toBe(GATES.free);
    expect(r.viewer.limits).toEqual({ sites: 1, seats: 1, competitorsPerSite: 0 });
  });

  it('reads a developer member: the account they sit on, with their own seat and role', async () => {
    const owner = await person('owner');
    const dev = await person('dev');
    const { accountId } = await personalAccount(db, owner.userId);
    // The developer's sign-up made them an account of their own; take their seat on it away, so
    // the owner's account is the only one they sit on.
    const own = await personalAccount(db, dev.userId);
    await db.query(`update public.seats set status = 'removed', removed_at = now() where id = $1`, [
      own.seatId,
    ]);
    const seatId = await addSeat(accountId, dev, 'developer');
    const r = await read(dev);
    expect(r.kind).toBe('viewer');
    if (r.kind !== 'viewer') return;
    expect(r.viewer.account.id).toBe(accountId);
    expect(r.viewer.seat).toEqual({ id: seatId, role: 'developer', theme: 'system' });
  });

  it('a stranger sees no account and no string of another account, even with a forged default', async () => {
    const owner = await person('owner');
    const stranger = await person('stranger');
    const victim = await personalAccount(db, owner.userId);
    const theirs = await personalAccount(db, stranger.userId);
    await db.query(`update public.seats set status = 'removed', removed_at = now() where id = $1`, [
      theirs.seatId,
    ]);
    // A default pointing at an account they do not sit on (as a bad write could leave it).
    await db.query(`update public.users set default_account_id = $1 where id = $2`, [
      victim.accountId,
      stranger.userId,
    ]);
    const r = await read(stranger);
    expect(r).toEqual({ kind: 'no_account', userId: stranger.userId });
    const seen = strings(r);
    expect(seen).not.toContain(victim.accountId);
    expect(seen).not.toContain(victim.seatId);
    expect(seen).not.toContain(owner.email);
  });

  it('a removed seat gives no account', async () => {
    const owner = await person('owner');
    const { seatId } = await personalAccount(db, owner.userId);
    await db.query(`update public.seats set status = 'removed', removed_at = now() where id = $1`, [
      seatId,
    ]);
    expect(await read(owner)).toEqual({ kind: 'no_account', userId: owner.userId });
  });

  it('with two accounts, the default one is read; with no usable default, neither is guessed', async () => {
    const a = await person('a');
    const b = await person('b');
    const mine = await personalAccount(db, a.userId);
    const other = await personalAccount(db, b.userId);
    await addSeat(other.accountId, a, 'account_manager');

    const r = await read(a);
    expect(r.kind === 'viewer' && r.viewer.account.id).toBe(mine.accountId);

    await db.query(`update public.users set default_account_id = $1 where id = $2`, [
      other.accountId,
      a.userId,
    ]);
    const r2 = await read(a);
    expect(r2.kind === 'viewer' && r2.viewer.account.id).toBe(other.accountId);
    expect(r2.kind === 'viewer' && r2.viewer.seat.role).toBe('account_manager');

    await db.query(`update public.users set default_account_id = null where id = $1`, [a.userId]);
    expect(await read(a)).toEqual({ kind: 'ambiguous', userId: a.userId });
  });

  it('a no-card trial past its end reads as Free, with Free limits', async () => {
    const owner = await person('trial');
    const { accountId } = await personalAccount(db, owner.userId);
    const start = new Date(NOW.getTime() - 20 * 86_400_000);
    const end = new Date(start.getTime() + 14 * 86_400_000);
    await db.query(
      `update public.accounts set state = 'pro_trial', tier = 'pro', trial_variant = 'no_card',
         trial_ends_at = $2::timestamptz, trial_used_at = $3::timestamptz, site_limit = 5, seat_limit = 2, competitor_limit = 1,
         state_history = state_history || jsonb_build_array(jsonb_build_object('state', 'pro_trial', 'since', $3::text))
       where id = $1`,
      [accountId, end.toISOString(), start.toISOString()],
    );
    const during = await read(owner, new Date(start.getTime() + 86_400_000));
    expect(during.kind === 'viewer' && during.viewer.tier).toBe('pro');
    expect(during.kind === 'viewer' && during.viewer.limits).toEqual({
      sites: 5,
      seats: 2,
      competitorsPerSite: 1,
    });
    const after = await read(owner);
    expect(after.kind === 'viewer' && after.viewer.tier).toBe('free');
    expect(after.kind === 'viewer' && after.viewer.gates).toBe(GATES.free);
    expect(after.kind === 'viewer' && after.viewer.limits).toEqual({
      sites: 1,
      seats: 1,
      competitorsPerSite: 0,
    });
  });

  it('a deleted account gives no account', async () => {
    const owner = await person('gone');
    const { accountId } = await personalAccount(db, owner.userId);
    await db.query(`update public.accounts set deleted_at = now() where id = $1`, [accountId]);
    expect(await read(owner)).toEqual({ kind: 'no_account', userId: owner.userId });
  });
  it('with two seats, a forged default naming neither account is not followed', async () => {
    const a = await person('two');
    const b = await person('other');
    const c = await person('victim');
    const mine = await personalAccount(db, a.userId);
    const other = await personalAccount(db, b.userId);
    const victim = await personalAccount(db, c.userId);
    await addSeat(other.accountId, a, 'developer');
    await db.query(`update public.users set default_account_id = $1 where id = $2`, [
      victim.accountId,
      a.userId,
    ]);
    const r = await read(a);
    expect(r).toEqual({ kind: 'ambiguous', userId: a.userId });
    const seen = strings(r);
    expect(seen).not.toContain(victim.accountId);
    expect(seen).not.toContain(mine.accountId);
  });
});

describe('the entitlement and the switcher list are read together (issue #676)', () => {
  it('neither waits for the other: each is held until both have been sent', async () => {
    const owner = await person('together');
    const { accountId } = await personalAccount(db, owner.userId);
    // The switcher's list is asked for only where there is more than one seat to list.
    const other = await personalAccount(db, (await person('together-too')).userId);
    await addSeat(other.accountId, owner, 'developer');
    let sent = 0;
    let release!: () => void;
    const both = new Promise<void>((resolve) => (release = resolve));
    const session = postgrestOver(db, {
      as: { userId: owner.userId },
      before: async ([from]) => {
        if (from![1] !== 'accounts') return;
        if (++sent === 2) release();
        // One after the other, the second is never sent and the first is refused here.
        const late = new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('the second read was not sent')), 2_000).unref(),
        );
        await Promise.race([both, late]);
      },
    });
    const r = await readViewer(
      { session, admin: postgrestOver(db), now: () => NOW },
      { id: owner.userId, email: owner.email },
    );
    expect(r).toMatchObject({ kind: 'viewer', viewer: { account: { id: accountId } } });
    expect(sent).toBe(2);
    expect(r).toEqual(await read(owner));
  });

  it('a person with one seat has their account read once, and listed as the switcher lists it', async () => {
    const solo = await person('solo');
    const { accountId } = await personalAccount(db, solo.userId);
    const log: Call[][] = [];
    const r = await readViewer(
      {
        session: postgrestOver(db, { as: { userId: solo.userId }, log }),
        admin: postgrestOver(db, { log }),
        now: () => NOW,
      },
      { id: solo.userId, email: solo.email },
    );
    expect(log.map(([from]) => from![1])).toEqual(['seats', 'accounts']);
    if (r.kind !== 'viewer') throw new Error(r.kind);
    expect(r.viewer.accounts).toEqual([
      { id: accountId, kind: 'personal', name: null, ownerEmail: null, firstSite: null },
    ]);
  });

  type Answer = { data: unknown; error: { message: string } | null };
  /** An owner's seat and another, and the answers of the two `accounts` reads: the entitlement asks for one row. */
  const answering = (entitlement: Answer, list: Answer) => {
    const from = (table: string) => {
      const seats = {
        data: [
          { id: 's1', account_id: 'a1', role: 'owner', theme: 'system' },
          { id: 's2', account_id: 'a2', role: 'developer', theme: 'system' },
        ],
      };
      let answer: unknown = table === 'seats' ? { ...seats, error: null } : list;
      const chain: Record<string, unknown> = {
        then: (ok: (v: unknown) => unknown) => Promise.resolve(answer).then(ok),
        maybeSingle: () => ((answer = entitlement), chain),
      };
      for (const m of ['select', 'eq', 'in', 'is']) chain[m] = () => chain;
      return chain;
    };
    const deps = { session: { from }, admin: { from }, now: () => NOW } as never;
    return readViewer(deps, { id: 'u1', email: null }, 'a1');
  };
  const none: Answer = { data: null, error: null };
  const down = (message: string): Answer => ({ data: null, error: { message } });

  it('no entitlement is no_account, whatever the list answered', async () => {
    const expected = { kind: 'no_account', userId: 'u1' };
    expect(await answering(none, { data: [], error: null })).toEqual(expected);
    expect(await answering(none, down('list down'))).toEqual(expected);
  });

  it('a failure in either read throws, the entitlement’s first', async () => {
    const row = {
      id: 'a1',
      kind: 'personal',
      name: null,
      state: 'free',
      tier: 'free',
      past_due_tier: null,
      past_due_since: null,
      trial_variant: null,
      trial_ends_at: null,
      trial_used_at: null,
      timezone: 'UTC',
      seat_limit: 1,
      site_limit: 1,
      competitor_limit: 0,
      state_history: [],
    };
    const ok: Answer = { data: row, error: null };
    await expect(answering(ok, down('list down'))).rejects.toThrow('accounts list failed');
    await expect(answering(down('row down'), { data: [], error: null })).rejects.toThrow(
      'accounts read failed: row down',
    );
    await expect(answering(down('row down'), down('list down'))).rejects.toThrow('row down');
  });
});

describe('readEntitlement', () => {
  it("reads each account a user sits on at that account's own tier", async () => {
    const u = await person('both');
    const p = await person('pro-owner');
    const free = await personalAccount(db, u.userId);
    const pro = await personalAccount(db, p.userId);
    await db.query(
      `update public.accounts set state = 'pro', tier = 'pro', site_limit = 5, seat_limit = 2,
         competitor_limit = 1, current_subscription_id = 'sub_026b',
         state_history = state_history || jsonb_build_array(jsonb_build_object('state', 'pro', 'since', now()::text))
       where id = $1`,
      [pro.accountId],
    );
    await addSeat(pro.accountId, u, 'developer');
    const session = postgrestOver(db, { as: { userId: u.userId } });
    const onFree = await readEntitlement(session, free.accountId, NOW);
    const onPro = await readEntitlement(session, pro.accountId, NOW);
    expect(onFree?.tier).toBe('free');
    expect(onFree?.gates).toBe(GATES.free);
    expect(onPro?.tier).toBe('pro');
    expect(onPro?.gates).toBe(GATES.pro);
    expect(onPro?.limits).toEqual({ sites: 5, seats: 2, competitorsPerSite: 1 });
  });

  it('is null for an account the caller does not sit on', async () => {
    const u = await person('outsider');
    const o = await person('insider');
    await personalAccount(db, u.userId);
    const theirs = await personalAccount(db, o.userId);
    const session = postgrestOver(db, { as: { userId: u.userId } });
    expect(await readEntitlement(session, theirs.accountId, NOW)).toBeNull();
  });
});

describe('the account a person chose (CC-31 D2b)', () => {
  /** A person with their own account and a seat on an agency's. */
  async function twoSeats() {
    const owner = await person('agency-owner');
    const agency = await personalAccount(db, owner.userId);
    await db.query(
      `update public.accounts set kind = 'agency', name = 'Summit Digital' where id = $1`,
      [agency.accountId],
    );
    const member = await person('member');
    const own = await personalAccount(db, member.userId);
    const seatId = await addSeat(agency.accountId, member, 'account_manager');
    return { owner, agency, member, own, seatId };
  }

  const accountOf = (r: ViewerResult) => (r.kind === 'viewer' ? r.viewer.account.id : r.kind);

  it('reads the chosen account when it is one of the caller’s active seats, and the default one without a choice', async () => {
    const w = await twoSeats();
    expect(accountOf(await read(w.member))).toBe(w.own.accountId);
    const r = await read(w.member, NOW, w.agency.accountId);
    expect(accountOf(r)).toBe(w.agency.accountId);
    if (r.kind !== 'viewer') return;
    expect(r.viewer.seat).toEqual({ id: w.seatId, role: 'account_manager', theme: 'system' });
    expect(accountOf(await read(w.member, NOW, w.own.accountId))).toBe(w.own.accountId);
  });

  it('lists the accounts the caller may act in, by name, and nothing of any other', async () => {
    const w = await twoSeats();
    const r = await read(w.member, NOW, w.agency.accountId);
    if (r.kind !== 'viewer') throw new Error(`expected a viewer, got ${r.kind}`);
    expect([...r.viewer.accounts].sort((a, b) => a.id.localeCompare(b.id))).toEqual(
      [
        {
          id: w.agency.accountId,
          kind: 'agency',
          name: 'Summit Digital',
          ownerEmail: null,
          firstSite: null,
        },
        // The caller owns this one: its owner's address is the caller's own.
        {
          id: w.own.accountId,
          kind: 'personal',
          name: null,
          ownerEmail: w.member.email,
          firstSite: null,
        },
      ].sort((a, b) => a.id.localeCompare(b.id)),
    );
    // One account: no switcher names it, so neither is read.
    const single = await read(w.owner);
    if (single.kind !== 'viewer') throw new Error(`expected a viewer, got ${single.kind}`);
    expect(single.viewer.accounts).toEqual([
      {
        id: w.agency.accountId,
        kind: 'agency',
        name: 'Summit Digital',
        ownerEmail: null,
        firstSite: null,
      },
    ]);
  });

  it('tells two unnamed personal accounts apart: the caller’s own address, the other’s first site (D-22)', async () => {
    const a = await person('a');
    const theirs = await personalAccount(db, a.userId);
    const b = await person('b');
    const own = await personalAccount(db, b.userId);
    await addSeat(theirs.accountId, b, 'developer');
    const base = randomUUID().slice(0, 8);
    /** One of A's sites, added on `day` of November. */
    const add = async (name: string, day: number, over: string = ''): Promise<string> => {
      const id = randomUUID();
      await insertRow(db, 'sites', {
        ...ROWS.sites(id, theirs.accountId, `${base}-${name}.example`),
        created_at: `2026-11-${String(day).padStart(2, '0')}T09:00:00Z`,
      });
      if (over) await db.query(`update public.sites set ${over} where id = $1`, [id]);
      return id;
    };
    // Added newest first, so the oldest is found by its date and not by the order rows come back
    // in. Older than its first site: a removed site and a staging copy. Newer: two more.
    const primary = await add('main', 5);
    await add('new', 4);
    await add('shop', 3);
    const staging = await add('old', 2);
    await add('gone', 1, 'removed_at = now()');
    await db.query(`update public.sites set staging_of_site_id = $1 where id = $2`, [
      primary,
      staging,
    ]);
    const r = await read(b);
    if (r.kind !== 'viewer') throw new Error(`expected a viewer, got ${r.kind}`);
    const byId = new Map(r.viewer.accounts.map((x) => [x.id, x]));
    expect(byId.get(own.accountId)).toMatchObject({ ownerEmail: b.email, firstSite: null });
    expect(byId.get(theirs.accountId)).toMatchObject({
      ownerEmail: null,
      firstSite: `${base}-shop.example`,
    });
    // A's address is in no part of what B reads.
    expect(strings(r)).not.toContain(a.email);
  });

  it('gives a scoped seat the first site its scope covers, not an older one it may not read (D-22)', async () => {
    const a = await person('a-scoped');
    const theirs = await personalAccount(db, a.userId);
    const b = await person('b-scoped');
    await personalAccount(db, b.userId);
    const seat = await addSeat(theirs.accountId, b, 'developer');
    await db.query(`update public.seats set client_scope_all = false where id = $1`, [seat]);
    const base = randomUUID().slice(0, 8);
    const site = async (name: string, day: number) => {
      const id = randomUUID();
      await insertRow(db, 'sites', {
        ...ROWS.sites(id, theirs.accountId, `${base}-${name}.example`),
        created_at: `2026-11-0${day}T09:00:00Z`,
      });
      return id;
    };
    await site('hidden', 1);
    const covered = await site('covered', 2);
    await db.query(
      `insert into public.seat_sites (seat_id, site_id, account_id) values ($1, $2, $3)`,
      [seat, covered, theirs.accountId],
    );
    const r = await read(b);
    if (r.kind !== 'viewer') throw new Error(`expected a viewer, got ${r.kind}`);
    const mine = r.viewer.accounts.find((x) => x.id === theirs.accountId)!;
    expect(mine.firstSite).toBe(`${base}-covered.example`);
    expect(strings(r)).not.toContain(`${base}-hidden.example`);
  });

  it('reads no site when the switcher can name every account without one', async () => {
    const w = await twoSeats(); // a named agency, and the member's own account
    const log: Call[][] = [];
    const r = await read(w.member, NOW, null, log);
    if (r.kind !== 'viewer') throw new Error(`expected a viewer, got ${r.kind}`);
    expect(log.some((request) => request.some((call) => call.includes('sites')))).toBe(false);
  });

  it('a choice naming another person’s account changes nothing', async () => {
    const w = await twoSeats();
    const other = await person('other');
    const theirs = await personalAccount(db, other.userId);
    const without = await read(w.member);
    const withForged = await read(w.member, NOW, theirs.accountId);
    expect(withForged).toEqual(without);
    expect(strings(withForged)).not.toContain(theirs.accountId);
    // One seat only: the forged choice is still not followed.
    expect(accountOf(await read(other, NOW, w.agency.accountId))).toBe(theirs.accountId);
  });

  it('a removed seat’s choice falls back to the default account', async () => {
    const w = await twoSeats();
    expect(accountOf(await read(w.member, NOW, w.agency.accountId))).toBe(w.agency.accountId);
    await db.query(`update public.seats set status = 'removed', removed_at = now() where id = $1`, [
      w.seatId,
    ]);
    const r = await read(w.member, NOW, w.agency.accountId);
    expect(accountOf(r)).toBe(w.own.accountId);
    if (r.kind !== 'viewer') return;
    expect(r.viewer.accounts.map((a) => a.id)).toEqual([w.own.accountId]);
  });

  it('a choice naming an account marked for deletion falls back', async () => {
    const w = await twoSeats();
    await db.query(
      `update public.accounts set deletion_confirmed_at = now(), purge_after = now() + interval '7 days' where id = $1`,
      [w.agency.accountId],
    );
    expect(accountOf(await read(w.member, NOW, w.agency.accountId))).toBe(w.own.accountId);
  });

  it('with two seats and no usable default, the choice decides and no choice stays ambiguous', async () => {
    const w = await twoSeats();
    await db.query(`update public.users set default_account_id = null where id = $1`, [
      w.member.userId,
    ]);
    expect((await read(w.member)).kind).toBe('ambiguous');
    expect(accountOf(await read(w.member, NOW, w.agency.accountId))).toBe(w.agency.accountId);
  });

  it('writes nothing: users.default_account_id is as it was, and every request is a read', async () => {
    const w = await twoSeats();
    const log: Call[][] = [];
    await read(w.member, NOW, w.agency.accountId, log);
    const written = log.filter((request) =>
      request.some(([method]) => ['insert', 'update', 'upsert', 'delete', 'rpc'].includes(method)),
    );
    expect(log.length).toBeGreaterThan(0);
    expect(written).toEqual([]);
    const { rows } = await db.query<{ default_account_id: string }>(
      `select default_account_id from public.users where id = $1`,
      [w.member.userId],
    );
    expect(rows[0]!.default_account_id).toBe(w.own.accountId);
  });
});

describe('the choice’s cookie', () => {
  it('is httpOnly, SameSite=Lax, for the whole site, and Secure in production', () => {
    const id = '0b1f6c1e-5a55-4d6e-9d2c-3f1c1b7a9e10';
    expect(accountCookie(id, true)).toEqual({
      name: ACCOUNT_COOKIE,
      value: id,
      httpOnly: true,
      sameSite: 'lax',
      secure: true,
      path: '/',
      maxAge: 60 * 60 * 24 * 365,
    });
    expect(accountCookie(id, false).secure).toBe(false);
  });

  it('reads back an account id and nothing else', () => {
    const id = '0b1f6c1e-5a55-4d6e-9d2c-3f1c1b7a9e10';
    expect(chosenAccount(id)).toBe(id);
    for (const bad of [undefined, '', 'x', id.toUpperCase(), `${id} `, `${id}'--`, id.slice(1)]) {
      expect(chosenAccount(bad)).toBeNull();
    }
    expect(() => accountCookie('not-an-id', true)).toThrow(RangeError);
  });

  it('is read from a request’s Cookie header among its other cookies, and from no other name', () => {
    const id = '0b1f6c1e-5a55-4d6e-9d2c-3f1c1b7a9e10';
    expect(chosenInHeader(`theme=dark; ${ACCOUNT_COOKIE}=${id}; cm_consent=granted`)).toBe(id);
    expect(chosenInHeader(`${ACCOUNT_COOKIE}=${id}`)).toBe(id);
    for (const header of [
      null,
      '',
      'theme=dark',
      `x${ACCOUNT_COOKIE}=${id}`,
      `${ACCOUNT_COOKIE}=nope`,
    ]) {
      expect(chosenInHeader(header)).toBeNull();
    }
  });
});
