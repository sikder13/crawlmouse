/**
 * Each site's last alert (issue #525), read as a signed-in seat through the PostgREST stand-in over
 * the migrated schema, so row security and the column grants apply as they do on the page.
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { applyAllMigrations, freshDb } from '../../../__tests__/helpers/pglite-migrations';
import { postgrestOver } from '../../../__tests__/helpers/postgrest-pglite';
import {
  ROWS,
  insertRow,
  personalAccount,
  prepareMeasurement,
  signUp,
} from '../../../__tests__/helpers/v2-check-tables';
import { readLastAlerts } from './last-alerts';

let db: PGlite;
beforeAll(async () => {
  db = await freshDb();
  await applyAllMigrations(db);
  await prepareMeasurement(db);
}, 300_000);
afterAll(async () => db.close());
afterEach(() => vi.restoreAllMocks());

async function siteOfNewAccount() {
  const userId = await signUp(db, `la-${randomUUID()}@example.com`);
  const { accountId } = await personalAccount(db, userId);
  const siteId = randomUUID();
  await insertRow(db, 'sites', ROWS.sites(siteId, accountId, `${siteId.slice(0, 8)}.example`));
  const ruleId = randomUUID();
  await insertRow(db, 'alert_rules', ROWS.alert_rules(ruleId, accountId, null));
  return { userId, siteId, ruleId };
}
type Owned = Awaited<ReturnType<typeof siteOfNewAccount>>;

type Row = ['email' | 'slack', 'sent' | 'failed' | 'suppressed', string | null];

/** One check's alert: a row for each channel given. */
async function alertOf(a: Owned, at: string, rows: Row[]) {
  const checkId = randomUUID();
  await insertRow(db, 'checks', ROWS.checks(checkId, a.siteId));
  for (const [channel, status, reason] of rows) {
    await insertRow(db, 'alert_events', {
      ...ROWS.alert_events(randomUUID(), a.ruleId, a.siteId, checkId),
      channel,
      status,
      reason,
      sent_at: at,
    });
  }
}
const read = (a: Owned, ids: string[] = [a.siteId]) =>
  readLastAlerts(postgrestOver(db, { maxRows: 1000, as: { userId: a.userId } }), ids);

describe('readLastAlerts', () => {
  it('answers the newest alert, each channel with what it answered', async () => {
    const a = await siteOfNewAccount();
    await alertOf(a, '2026-12-01T10:00:00Z', [['email', 'failed', 'send_exhausted']]);
    await alertOf(a, '2026-12-02T10:00:00Z', [
      ['email', 'sent', null],
      ['slack', 'failed', 'slack_404'],
    ]);
    expect((await read(a)).get(a.siteId)).toEqual({
      at: '2026-12-02T10:00:00.000Z',
      channels: [
        { channel: 'email', outcome: 'sent' },
        { channel: 'slack', outcome: 'failed' },
      ],
    });
  });

  it('a send still being retried is retrying, not failed', async () => {
    const a = await siteOfNewAccount();
    await alertOf(a, '2026-12-02T10:00:00Z', [['email', 'failed', 'send_retrying']]);
    expect((await read(a)).get(a.siteId)?.channels).toEqual([
      { channel: 'email', outcome: 'retrying' },
    ]);
  });

  it('a site with no alert, or with one deliberately not sent alone, answers null', async () => {
    const a = await siteOfNewAccount();
    expect(await read(a)).toEqual(new Map([[a.siteId, null]]));
    await alertOf(a, '2026-12-02T10:00:00Z', [['email', 'suppressed', 'address_suppressed']]);
    expect(await read(a)).toEqual(new Map([[a.siteId, null]]));
  });

  it('reads nothing of another account’s alerts', async () => {
    const a = await siteOfNewAccount();
    const b = await siteOfNewAccount();
    await alertOf(b, '2026-12-02T10:00:00Z', [['slack', 'sent', null]]);
    expect((await read(a, [b.siteId])).get(b.siteId)).toBeNull();
    expect((await read(b)).get(b.siteId)?.channels).toHaveLength(1);
  });

  it('a failed read leaves the site out, so it is not read as having had no alert', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const builder: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'in', 'order', 'limit']) builder[m] = () => builder;
    builder.then = (ok: (v: unknown) => unknown) =>
      Promise.resolve({ data: null, error: { code: '57014', message: 'canary' } }).then(ok);
    const down = { from: () => builder } as unknown as SupabaseClient;
    const id = randomUUID();
    expect((await readLastAlerts(down, [id])).has(id)).toBe(false);
    expect(JSON.stringify(logged.mock.calls)).toContain('57014');
    expect(JSON.stringify(logged.mock.calls)).not.toContain('canary');
  });
});
