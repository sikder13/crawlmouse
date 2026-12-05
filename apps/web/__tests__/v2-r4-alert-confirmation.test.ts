import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyAllMigrations, asRole, freshDb, readRollback } from './helpers/pglite-migrations';
import {
  ROWS,
  SHA,
  insertRow,
  personalAccount,
  prepareMeasurement,
  signUp,
} from './helpers/v2-check-tables';

/**
 * Owner rule R4, increment 2: migration 20261203000003 records each alert_events row's standing with
 * the alert's second read, per rule, through record_alert_delivery. Three databases: every migration
 * (`db`), every migration but this one (`before`, what production holds between the app's deploy and
 * the owner's apply), and every migration then this one's rollback (`after`).
 */

const FILE = '20261203000003_v2_r4_alert_confirmation.sql';
const SENT_AT = '2026-12-05T15:30:00.000Z';
const CONFIRMED_AT = '2026-12-05T15:20:00.000Z';

const dbs: Record<'db' | 'before' | 'after', PGlite> = {} as never;

beforeAll(async () => {
  dbs.db = await freshDb();
  await applyAllMigrations(dbs.db);
  await prepareMeasurement(dbs.db);
  dbs.before = await freshDb();
  await applyAllMigrations(dbs.before, undefined, (f) => f !== FILE);
  await prepareMeasurement(dbs.before);
  dbs.after = await freshDb();
  await applyAllMigrations(dbs.after);
  await dbs.after.exec(readRollback(FILE.replace(/\.sql$/, '.revert.sql')));
  await prepareMeasurement(dbs.after);
}, 600_000);
afterAll(async () => Promise.all(Object.values(dbs).map((d) => d.close())));

function on(db: PGlite) {
  const svc = async <T>(sql: string, args: unknown[] = []): Promise<T[]> =>
    asRole(db, 'service_role', null, async (tx) => (await tx.query<T>(sql, args)).rows);
  return {
    svc,
    async setup() {
      const userId = await signUp(db, `r4-${randomUUID()}@example.com`);
      const { accountId } = await personalAccount(db, userId);
      const siteId = randomUUID();
      const checkId = randomUUID();
      await insertRow(db, 'sites', ROWS.sites(siteId, accountId, `${siteId.slice(0, 8)}.example`));
      await insertRow(db, 'checks', { ...ROWS.checks(checkId, siteId) });
      const changeId = randomUUID();
      await insertRow(db, 'changes', {
        ...ROWS.changes(changeId, siteId, checkId),
        subject: 'crawler_access',
        ua: 'GPTBot',
      });
      await svc(`select public.seed_default_alert_rules($1)`, [accountId]);
      const { rows } = await db.query<{ id: string }>(
        `select id from public.alert_rules where account_id = $1 and site_id is null and kind = 'crawler_blocked'`,
        [accountId],
      );
      return { siteId, checkId, changeId, ruleId: rows[0]!.id };
    },
    record: (p: unknown) =>
      svc(`select public.record_alert_delivery($1::jsonb)`, [JSON.stringify(p)]),
    async row(ruleId: string) {
      const { rows } = await db.query<Record<string, unknown>>(
        `select * from public.alert_events where rule_id = $1`,
        [ruleId],
      );
      return rows[0] ?? null;
    },
  };
}

type Setup = Awaited<ReturnType<ReturnType<typeof on>['setup']>>;
const delivery = (
  s: Setup,
  extra: Record<string, unknown>,
  status: 'sent' | 'suppressed' = 'sent',
) => ({
  check_id: s.checkId,
  site_id: s.siteId,
  channel: 'email',
  status,
  reason: status === 'sent' ? null : 'unconfirmed',
  destination_hash: SHA(7),
  provider_message_id: status === 'sent' ? 'msg_1' : null,
  slack_channel: null,
  sent_at: SENT_AT,
  rules: [{ rule_id: s.ruleId, change_ids: [s.changeId], ...extra }],
});

describe('migration 20261203000003: each rule’s standing with the second read', () => {
  it('records a confirmed send with when, and each other standing with no time', async () => {
    const d = on(dbs.db);
    for (const [extra, status] of [
      [{ confirmation: 'confirmed', confirmed_at: CONFIRMED_AT }, 'sent'],
      [{ confirmation: 'not_needed' }, 'sent'],
      [{ confirmation: 'unconfirmed_sent' }, 'sent'],
      [{ confirmation: 'unconfirmed_held' }, 'suppressed'],
    ] as const) {
      const s = await d.setup();
      await d.record(delivery(s, extra, status));
      const row = await d.row(s.ruleId);
      expect([extra.confirmation, row?.confirmation, row?.confirmed_at]).toEqual([
        extra.confirmation,
        extra.confirmation,
        'confirmed_at' in extra ? new Date(CONFIRMED_AT) : null,
      ]);
    }
  });

  it('records null for a caller that gives no standing, as before', async () => {
    const d = on(dbs.db);
    const s = await d.setup();
    await d.record(delivery(s, {}));
    const row = await d.row(s.ruleId);
    expect([row?.status, row?.confirmation, row?.confirmed_at]).toEqual(['sent', null, null]);
  });

  it('refuses a standing a rule cannot have, and writes nothing', async () => {
    const d = on(dbs.db);
    for (const [extra, status] of [
      [{ confirmation: 'confirmed' }, 'sent'],
      [{ confirmation: 'not_needed', confirmed_at: CONFIRMED_AT }, 'sent'],
      [{ confirmed_at: CONFIRMED_AT }, 'sent'],
      [{ confirmation: 'unconfirmed_held' }, 'sent'],
      [{ confirmation: 'maybe' }, 'sent'],
    ] as const) {
      const s = await d.setup();
      await expect(d.record(delivery(s, extra, status)), JSON.stringify(extra)).rejects.toThrow(
        /confirmation is not one it can have/,
      );
      expect(await d.row(s.ruleId)).toBeNull();
    }
  });

  it('replaces the standing with the row on a retry', async () => {
    const d = on(dbs.db);
    const s = await d.setup();
    await d.record(delivery(s, { confirmation: 'unconfirmed_sent' }));
    await d.record(delivery(s, { confirmation: 'confirmed', confirmed_at: CONFIRMED_AT }));
    const row = await d.row(s.ruleId);
    expect([row?.confirmation, row?.confirmed_at]).toEqual(['confirmed', new Date(CONFIRMED_AT)]);
  });

  it('holds the table to the same rule as the function, a time with no standing included', async () => {
    const d = on(dbs.db);
    const s = await d.setup();
    await d.record(delivery(s, { confirmation: 'not_needed' }));
    for (const set of [
      `confirmation = 'confirmed'`,
      `confirmation = null, confirmed_at = now()`,
      `confirmation = 'unconfirmed_held'`,
    ]) {
      await expect(
        dbs.db.query(`update public.alert_events set ${set} where rule_id = $1`, [s.ruleId]),
        set,
      ).rejects.toThrow(/alert_events_confirmation/);
    }
  });

  it('lets a signed-in member read the two columns, as the others beside them', async () => {
    const { rows } = await dbs.db.query<{ column_name: string }>(
      `select column_name from information_schema.column_privileges
        where table_schema = 'public' and table_name = 'alert_events' and grantee = 'authenticated'
          and privilege_type = 'SELECT' and column_name in ('confirmation', 'confirmed_at')
        order by column_name`,
    );
    expect(rows.map((r) => r.column_name)).toEqual(['confirmation', 'confirmed_at']);
  });
});

describe('before the owner applies it, and after its rollback', () => {
  it('the app may send the per-rule keys first: migration 028’s function records the row and drops them', async () => {
    for (const db of [dbs.before, dbs.after]) {
      const d = on(db);
      const s = await d.setup();
      await d.record(delivery(s, { confirmation: 'confirmed', confirmed_at: CONFIRMED_AT }));
      const row = await d.row(s.ruleId);
      expect([row?.status, 'confirmation' in (row ?? {})]).toEqual(['sent', false]);
    }
  });
});
