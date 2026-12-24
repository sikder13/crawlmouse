import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accountOf, anonymousCheck, doorDb, signUp } from '../../../__tests__/v2/_lib/door-pglite';
import { postgrestOver } from '../../../__tests__/helpers/postgrest-pglite';
import { FOLLOW_UP_KEEP_DAYS, supabaseFollowUpStore, type FollowUpStore } from './follow-up-store';

/** The day-2 follow-up's port (follow-up-store.ts), through PostgREST's calls on the migrated schema. */

let db: PGlite;
let store: FollowUpStore;

beforeAll(async () => {
  db = await doorDb();
  store = supabaseFollowUpStore(postgrestOver(db, { maxRows: 1000 }));
}, 300_000);
afterAll(async () => db.close());

const waiting = async (source: string): Promise<string[]> => {
  const { rows } = await db.query<{ email: string }>(
    `select email from public.waitlist where source = $1 order by email`,
    [source],
  );
  return rows.map((r) => r.email);
};

describe('supabaseFollowUpStore: the address', () => {
  it('waits under its check, once, and is gone when removed', async () => {
    const [a, b] = [randomUUID(), randomUUID()];
    await store.enroll(a, 'dana@example.com');
    await store.enroll(a, 'dana@example.com');
    await store.enroll(b, 'dana@example.com');
    expect(await waiting(`day2:${a}`)).toEqual(['dana@example.com']);
    expect(await store.address(a)).toBe('dana@example.com');
    await store.remove(a);
    expect(await store.address(a)).toBeNull();
    expect(await store.address(b)).toBe('dana@example.com');
  });

  it('a corrected address replaces the one left before', async () => {
    const id = randomUUID();
    await store.enroll(id, 'dnaa@example.com');
    await store.enroll(id, 'dana@example.com');
    expect(await waiting(`day2:${id}`)).toEqual(['dana@example.com']);
  });

  it('the purge deletes rows past their days, and leaves newer ones and the developer list', async () => {
    const [old, recent] = [randomUUID(), randomUUID()];
    await store.enroll(old, 'old@example.com');
    await store.enroll(recent, 'recent@example.com');
    await db.query(`insert into public.waitlist (email) values ('dev@example.com')`);
    const now = new Date();
    await db.query(
      `update public.waitlist set created_at = $1
        where source = $2 or email = 'dev@example.com'`,
      [
        new Date(now.getTime() - FOLLOW_UP_KEEP_DAYS * 86_400_000 - 60_000).toISOString(),
        `day2:${old}`,
      ],
    );
    expect(await store.purge(now)).toBe(1);
    expect(await store.address(old)).toBeNull();
    expect(await store.address(recent)).toBe('recent@example.com');
    expect(await waiting('developers')).toEqual(['dev@example.com']);
  });
});

describe('supabaseFollowUpStore: the check as it stands', () => {
  const check = (host: string) => anonymousCheck(db, host, new Date(Date.now() + 86_400_000));

  it('reads one no account keeps, and null once it is deleted', async () => {
    const ids = await check('unkept.example');
    expect(await store.check(ids.checkId)).toMatchObject({
      host: 'unkept.example',
      accountId: null,
      removed: false,
      marked: false,
    });
    expect(await store.check(randomUUID())).toBeNull();
  });

  it('reads a kept one: its account, a removed site and an account being deleted', async () => {
    const ids = await check('kept.example');
    const account = await accountOf(db, await signUp(db, `fu-${randomUUID()}@example.com`));
    await db.query(`update public.sites set account_id = $1 where id = $2`, [
      account.id,
      ids.siteId,
    ]);
    const read = () => store.check(ids.checkId);
    expect(await read()).toMatchObject({ accountId: account.id, removed: false, marked: false });
    await db.query(`update public.sites set removed_at = now() where id = $1`, [ids.siteId]);
    expect(await read()).toMatchObject({ removed: true, marked: false });
    await db.query(
      `update public.accounts
          set deletion_confirmed_at = now(), purge_after = now() + interval '7 days' where id = $1`,
      [account.id],
    );
    expect(await read()).toMatchObject({ marked: true });
  });
});
