import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyAllMigrations,
  freshDb,
  readMigration,
  readRollback,
} from './helpers/pglite-migrations';

const MIGRATION = '20261230000001_incident_seen_source.sql';
const ROLLBACK = '20261230000001_incident_seen_source.revert.sql';
const SOURCES = [
  'full_audit',
  'daily_look',
  'hourly_robots_read',
  'deploy_look',
  'rival_look',
  'fix_retest',
  'manual_look',
];

let db: PGlite;
let incident: string;

beforeAll(async () => {
  db = await freshDb();
  await applyAllMigrations(db);
  const a = await db.query<{ id: string }>(
    "insert into public.accounts (kind, state, seat_limit, site_limit, state_history) values ('personal', 'free', 1, 1, '[{\"state\":\"free\"}]'::jsonb) returning id",
  );
  const s = await db.query<{ id: string }>(
    "insert into public.sites (account_id, host) values ($1, 'seen.lab.crawlmouse.com') returning id",
    [a.rows[0]!.id],
  );
  const i = await db.query<{ id: string }>(
    "insert into public.incidents (site_id, opened_at, level, cause_key) values ($1, now(), 'worth_knowing', 'grade') returning id",
    [s.rows[0]!.id],
  );
  incident = i.rows[0]!.id;
}, 300_000);
afterAll(async () => db?.close());

async function columns() {
  const { rows } = await db.query(
    "select data_type, is_nullable, column_default from information_schema.columns where table_schema = 'public' and table_name = 'incidents' and column_name = 'seen_source'",
  );
  return rows;
}

async function stored() {
  const { rows } = await db.query<{ seen_source: string | null }>(
    'select seen_source from public.incidents where id = $1',
    [incident],
  );
  return rows[0]!.seen_source;
}

async function privileges() {
  const { rows } = await db.query(
    "select has_column_privilege('authenticated', 'public.incidents', 'seen_source', 'SELECT') as member_read, has_column_privilege('authenticated', 'public.incidents', 'seen_source', 'INSERT') as member_insert, has_column_privilege('authenticated', 'public.incidents', 'seen_source', 'UPDATE') as member_update, has_column_privilege('anon', 'public.incidents', 'seen_source', 'SELECT') as anon_read",
  );
  return rows[0];
}

describe('migration 20261230000001: how an incident was seen', () => {
  it('adds a nullable column, and an incident written without a source has none', async () => {
    expect(await columns()).toEqual([
      { data_type: 'text', is_nullable: 'YES', column_default: null },
    ]);
    expect(await stored()).toBeNull();
  });

  it('stores each known source and refuses any other', async () => {
    for (const source of SOURCES) {
      await db.query('update public.incidents set seen_source = $1 where id = $2', [
        source,
        incident,
      ]);
      expect(await stored()).toBe(source);
    }
    await expect(
      db.query("update public.incidents set seen_source = 'unknown' where id = $1", [incident]),
    ).rejects.toMatchObject({ code: '23514' });
    expect(await stored()).toBe('manual_look');
  });

  it('lets signed-in members read the column and gives no other client access', async () => {
    expect(await privileges()).toEqual({
      member_read: true,
      member_insert: false,
      member_update: false,
      anon_read: false,
    });
  });

  it('applies again and keeps what is stored', async () => {
    await db.exec(readMigration(MIGRATION));
    expect(await stored()).toBe('manual_look');
  });

  it('rolls back without removing the incident, and the migration applies again after it', async () => {
    await db.exec(readRollback(ROLLBACK));
    expect(await columns()).toEqual([]);
    const { rows } = await db.query('select id from public.incidents where id = $1', [incident]);
    expect(rows).toHaveLength(1);

    await db.exec(readMigration(MIGRATION));
    expect(await stored()).toBeNull();
    expect(await privileges()).toMatchObject({ member_read: true });
  });
});
