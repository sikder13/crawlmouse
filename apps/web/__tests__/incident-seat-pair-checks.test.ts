import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyAllMigrations,
  freshDb,
  readMigration,
  readRollback,
} from './helpers/pglite-migrations';

const MIGRATION = '20261229000009_incident_seat_pair_checks.sql';
const ROLLBACK = '20261229000009_incident_seat_pair_checks.revert.sql';

let db: PGlite;
beforeAll(async () => {
  db = await freshDb();
  await applyAllMigrations(db);
}, 300_000);
afterAll(async () => db?.close());

// The five delete cases, in one block. The same block runs in the rolled-back staging dry run.
// It ends by raising CZ001, which removes every fixture row and reports that every case passed.
const DELETE_CASES = String.raw`
do $test$
declare
  a uuid; s uuid; site uuid; i uuid;
  n int;
  refused boolean;
begin
  -- 1. Delete a seat that acknowledged an incident: the incident stays and keeps its time.
  insert into public.accounts (kind, state, seat_limit, site_limit, state_history)
    values ('personal', 'free', 1, 1, '[{"state":"free"}]'::jsonb) returning id into a;
  insert into public.seats (account_id, invited_email, role, status)
    values (a, 'pair-1@example.test', 'owner', 'invited') returning id into s;
  insert into public.sites (account_id, host) values (a, 'pair-1.lab.crawlmouse.com') returning id into site;
  insert into public.incidents (site_id, opened_at, level, cause_key, acknowledged_by, acknowledged_at)
    values (site, now(), 'urgent', 'robots', s, now()) returning id into i;
  delete from public.seats where id = s;
  select count(*) into n from public.incidents
   where id = i and acknowledged_by is null and acknowledged_at is not null;
  if n <> 1 then raise exception 'FAIL case 1: delete a seat that acknowledged'; end if;

  -- 2. Delete the account of a seat that acknowledged an incident: the incident goes with the site.
  insert into public.accounts (kind, state, seat_limit, site_limit, state_history)
    values ('personal', 'free', 1, 1, '[{"state":"free"}]'::jsonb) returning id into a;
  insert into public.seats (account_id, invited_email, role, status)
    values (a, 'pair-2@example.test', 'owner', 'invited') returning id into s;
  insert into public.sites (account_id, host) values (a, 'pair-2.lab.crawlmouse.com') returning id into site;
  insert into public.incidents (site_id, opened_at, level, cause_key, acknowledged_by, acknowledged_at)
    values (site, now(), 'urgent', 'robots', s, now()) returning id into i;
  delete from public.accounts where id = a;
  select count(*) into n from public.incidents where id = i;
  if n <> 0 then raise exception 'FAIL case 2: delete the account of a seat that acknowledged'; end if;

  -- 3. Delete a seat that accepted an incident: the incident stays and keeps its time.
  insert into public.accounts (kind, state, seat_limit, site_limit, state_history)
    values ('personal', 'free', 1, 1, '[{"state":"free"}]'::jsonb) returning id into a;
  insert into public.seats (account_id, invited_email, role, status)
    values (a, 'pair-3@example.test', 'owner', 'invited') returning id into s;
  insert into public.sites (account_id, host) values (a, 'pair-3.lab.crawlmouse.com') returning id into site;
  insert into public.incidents (site_id, opened_at, level, cause_key, accepted_by, accepted_at, closed_at, close_reason)
    values (site, now(), 'urgent', 'robots', s, now(), now(), 'accepted') returning id into i;
  delete from public.seats where id = s;
  select count(*) into n from public.incidents
   where id = i and accepted_by is null and accepted_at is not null;
  if n <> 1 then raise exception 'FAIL case 3: delete a seat that accepted'; end if;

  -- 4. Delete the account of a seat that accepted an incident: the incident goes with the site.
  insert into public.accounts (kind, state, seat_limit, site_limit, state_history)
    values ('personal', 'free', 1, 1, '[{"state":"free"}]'::jsonb) returning id into a;
  insert into public.seats (account_id, invited_email, role, status)
    values (a, 'pair-4@example.test', 'owner', 'invited') returning id into s;
  insert into public.sites (account_id, host) values (a, 'pair-4.lab.crawlmouse.com') returning id into site;
  insert into public.incidents (site_id, opened_at, level, cause_key, accepted_by, accepted_at, closed_at, close_reason)
    values (site, now(), 'urgent', 'robots', s, now(), now(), 'accepted') returning id into i;
  delete from public.accounts where id = a;
  select count(*) into n from public.incidents where id = i;
  if n <> 0 then raise exception 'FAIL case 4: delete the account of a seat that accepted'; end if;

  -- 5. Delete a seat when no incident names it: the incident is unchanged.
  insert into public.accounts (kind, state, seat_limit, site_limit, state_history)
    values ('personal', 'free', 1, 1, '[{"state":"free"}]'::jsonb) returning id into a;
  insert into public.seats (account_id, invited_email, role, status)
    values (a, 'pair-5@example.test', 'owner', 'invited') returning id into s;
  insert into public.sites (account_id, host) values (a, 'pair-5.lab.crawlmouse.com') returning id into site;
  insert into public.incidents (site_id, opened_at, level, cause_key)
    values (site, now(), 'urgent', 'robots') returning id into i;
  delete from public.seats where id = s;
  select count(*) into n from public.incidents
   where id = i and acknowledged_by is null and acknowledged_at is null
     and accepted_by is null and accepted_at is null;
  if n <> 1 then raise exception 'FAIL case 5: delete a seat no incident names'; end if;

  -- A seat with no time is still refused, for both pairs.
  insert into public.seats (account_id, invited_email, role, status)
    values (a, 'pair-6@example.test', 'owner', 'invited') returning id into s;
  refused := false;
  begin
    update public.incidents set acknowledged_by = s where id = i;
  exception when check_violation then refused := true;
  end;
  if not refused then raise exception 'FAIL a seat with no acknowledged time was accepted'; end if;
  refused := false;
  begin
    update public.incidents set accepted_by = s where id = i;
  exception when check_violation then refused := true;
  end;
  if not refused then raise exception 'FAIL a seat with no accepted time was accepted'; end if;

  raise exception 'all five delete cases passed' using errcode = 'CZ001';
end
$test$;
`;

async function runCases(): Promise<{ code?: string; message: string }> {
  try {
    await db.exec(DELETE_CASES);
    return { message: 'the block returned without raising' };
  } catch (e) {
    const err = e as { code?: string; message: string };
    return { code: err.code, message: err.message };
  }
}

async function checkDefs() {
  const { rows } = await db.query<{ name: string; def: string }>(
    `select conname as name, pg_get_constraintdef(oid) as def
       from pg_constraint
      where conrelid = 'public.incidents'::regclass
        and conname in ('incidents_ack_pair', 'incidents_accept_pair')
      order by conname`,
  );
  return rows;
}

describe('migration 20261229000009: incident seat pair checks', () => {
  it('lets a seat, or its account, be deleted after it acknowledged or accepted an incident', async () => {
    const result = await runCases();
    expect(result).toEqual({ code: 'CZ001', message: 'all five delete cases passed' });
    const { rows } = await db.query<{ n: number }>(
      `select count(*)::int as n from public.seats where invited_email like 'pair-%@example.test'`,
    );
    expect(rows[0]?.n).toBe(0);
  });

  it('applies again and changes nothing', async () => {
    const before = await checkDefs();
    await db.exec(readMigration(MIGRATION));
    expect(await checkDefs()).toEqual(before);
    expect(before).toHaveLength(2);
  });

  it('its rollback restores the original checks, and the migration applies again after it', async () => {
    await db.exec(readRollback(ROLLBACK));
    const restored = await checkDefs();
    expect(restored.map((r) => r.def)).toEqual([
      'CHECK (((accepted_by IS NULL) = (accepted_at IS NULL)))',
      'CHECK (((acknowledged_by IS NULL) = (acknowledged_at IS NULL)))',
    ]);
    const refused = await runCases();
    expect(refused.code).toBe('23514');

    await db.exec(readMigration(MIGRATION));
    expect((await checkDefs()).map((r) => r.def)).toEqual([
      'CHECK (((accepted_by IS NULL) OR (accepted_at IS NOT NULL)))',
      'CHECK (((acknowledged_by IS NULL) OR (acknowledged_at IS NOT NULL)))',
    ]);
    expect(await runCases()).toEqual({ code: 'CZ001', message: 'all five delete cases passed' });
  });
});
