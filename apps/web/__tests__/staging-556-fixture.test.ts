import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyAllMigrations, freshDb } from './helpers/pglite-migrations';
import {
  ROWS,
  insertRow,
  personalAccount,
  prepareMeasurement,
  signUp,
} from './helpers/v2-check-tables';

// Issue #623: docs/ops/staging-556-fixture.sql, run as committed against the migrated schema.
const SQL = readFileSync(
  fileURLToPath(new URL('../../../docs/ops/staging-556-fixture.sql', import.meta.url)),
  'utf8',
);
const SITE = 'd06a17c5-ad75-4cfe-bbb2-379c00b5e679';
const DELETE_MARK = '-- delete, only after the re-measure\n';

describe('docs/ops/staging-556-fixture.sql', () => {
  let db: PGlite;
  const otherSite = randomUUID();

  const count = async (siteId: string) =>
    (
      await db.query<{ n: number }>(
        `select count(*)::int as n from public.site_fixes where site_id = $1`,
        [siteId],
      )
    ).rows[0]!.n;

  beforeAll(async () => {
    db = await freshDb();
    await applyAllMigrations(db);
    await prepareMeasurement(db);
    const { accountId } = await personalAccount(db, await signUp(db, 'owner@example.com'));
    for (const [siteId, host] of [
      [SITE, 'large.example'],
      [otherSite, 'other.example'],
    ] as const) {
      const checkId = randomUUID();
      await insertRow(db, 'sites', ROWS.sites(siteId, accountId, host));
      await insertRow(db, 'checks', ROWS.checks(checkId, siteId));
      for (let n = 1; n <= 47; n++) {
        await insertRow(db, 'site_fixes', {
          ...ROWS.site_fixes(randomUUID(), siteId, checkId, n),
          title: `Fix ${n}`,
        });
      }
    }
  }, 120_000);

  afterAll(async () => {
    await db?.close();
  });

  it('adds fixes 48 to 3047 to the staging site, once, and the delete takes them out again', async () => {
    await db.exec(SQL);
    const { rows } = await db.query<{ number: number; fingerprint: string; title: string }>(
      `select number, fingerprint, title from public.site_fixes
        where site_id = $1 and number > 47 order by number`,
      [SITE],
    );
    expect(rows).toHaveLength(3000);
    expect(rows[0]).toEqual({ number: 48, fingerprint: 'ce75556f00000001', title: 'Fix 1' });
    expect(rows.at(-1)).toEqual({ number: 3047, fingerprint: 'ce75556f00000bb8', title: 'Fix 1' });
    expect(rows.filter((r) => !/^[0-9a-f]{16}$/.test(r.fingerprint))).toEqual([]);
    expect(await count(SITE)).toBe(3047);
    expect(await count(otherSite)).toBe(47);

    // A second run finds the seeded rows and adds nothing.
    await db.exec(SQL);
    expect(await count(SITE)).toBe(3047);

    // The delete ships commented out; uncommented, it removes the seeded rows and no others.
    const commented = SQL.split(DELETE_MARK)[1]!;
    await db.exec(commented.replace(/^-- /gm, ''));
    expect(await count(SITE)).toBe(47);
    expect(await count(otherSite)).toBe(47);
  }, 60_000);
});
