import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { applyAllMigrations, freshDb, readRollback } from './helpers/pglite-migrations';
import {
  ROWS,
  insertRow,
  prepareMeasurement,
  seedWorld,
  type World,
} from './helpers/v2-check-tables';

/**
 * R1's migration (20261203000001_v2_r1_deferred_keeps_progress): a check that is waiting to resume
 * keeps its progress and its start time, so its page can show what finished while it waits. Runs the
 * real migration and rollback files on PGlite.
 */
const MIGRATION = '20261203000001_v2_r1_deferred_keeps_progress';
const PROGRESS = { steps: [] };
const RESUME = '2026-12-03T16:00:00Z';
const STARTED = '2026-12-03T14:00:00Z';

let db: PGlite;
let world: World;

async function migrated(tag: string): Promise<[PGlite, World]> {
  const d = await freshDb();
  await applyAllMigrations(d);
  await prepareMeasurement(d);
  return [d, await seedWorld(d, tag)];
}

beforeAll(async () => {
  [db, world] = await migrated('r1');
}, 120_000);

/** A check row on a new site, with `over` applied to an ungraded, not-ended base of `status`. */
async function insertCheck(status: string, over: Record<string, unknown>): Promise<string> {
  const site = randomUUID();
  const id = randomUUID();
  await insertRow(db, 'sites', ROWS.sites(site, world.accountId, `r1-${site.slice(0, 8)}.example`));
  await insertRow(db, 'checks', {
    ...ROWS.checks(id, site),
    status,
    started_at: null,
    finished_at: null,
    coverage: null,
    technical_seo: null,
    ai_readability: null,
    lineage_id: null,
    deferred_until: status === 'deferred' ? RESUME : null,
    ...over,
  });
  return id;
}

/** The constraint a rejected insert names, or null when it was stored. */
async function refusedBy(status: string, over: Record<string, unknown>): Promise<string | null> {
  try {
    await db.exec('begin');
    await insertCheck(status, over);
    await db.exec('commit');
    return null;
  } catch (e) {
    await db.exec('rollback');
    const m = /constraint "([a-z_]+)"/.exec(String((e as Error).message));
    return m ? m[1]! : String(e);
  }
}

describe('a deferred check keeps what it had done', () => {
  it('stores a deferred check that started, with its progress', async () => {
    expect(await refusedBy('deferred', { started_at: STARTED, progress: PROGRESS })).toBeNull();
  });
  it('stores a deferred check that started, without progress', async () => {
    expect(await refusedBy('deferred', { started_at: STARTED })).toBeNull();
  });
  it('stores a deferred check that never started, as before', async () => {
    expect(await refusedBy('deferred', {})).toBeNull();
  });
});

describe('the rules that stay', () => {
  it('refuses progress on a deferred check that never started', async () => {
    expect(await refusedBy('deferred', { progress: PROGRESS })).toBe('checks_progress');
  });
  it('refuses a queued check that started', async () => {
    expect(await refusedBy('queued', { started_at: STARTED })).toBe('checks_not_started');
  });
  it('refuses progress on a queued check', async () => {
    expect(await refusedBy('queued', { progress: PROGRESS })).toBe('checks_progress');
  });
  it('refuses a running check without progress', async () => {
    expect(await refusedBy('running', { started_at: STARTED })).toBe('checks_progress');
  });
  it('refuses progress on a finished check', async () => {
    const f = ROWS.checks(randomUUID(), randomUUID());
    expect(
      await refusedBy('finished', {
        started_at: f.started_at,
        finished_at: f.finished_at,
        coverage: f.coverage,
        technical_seo: f.technical_seo,
        ai_readability: f.ai_readability,
        lineage_id: f.lineage_id,
        progress: PROGRESS,
      }),
    ).toBe('checks_progress');
  });
});

describe('a deferred check can still be failed (a cancel, or the pause gate)', () => {
  it('fail_check fails a deferred check that started: progress and deferred_until cleared', async () => {
    const id = await insertCheck('deferred', { started_at: STARTED, progress: PROGRESS });
    const call = async () =>
      (
        await db.query<{ moved: boolean }>(
          `select public.fail_check($1::uuid, 'canceled') as moved`,
          [id],
        )
      ).rows[0]!.moved;
    expect(await call()).toBe(true);
    const { rows } = await db.query<Record<string, unknown>>(
      'select status, failure_reason, progress, deferred_until, finished_at from public.checks where id = $1',
      [id],
    );
    expect(rows[0]).toMatchObject({
      status: 'failed',
      failure_reason: 'canceled',
      progress: null,
      deferred_until: null,
    });
    expect(rows[0]!.finished_at).not.toBeNull();
    // A retried call finds it failed with the same reason.
    expect(await call()).toBe(true);
  });
});

describe('the rollback', () => {
  it('clears what a deferred check kept, then restores the old rules', async () => {
    [db, world] = await migrated('r1-revert');
    const kept = await insertCheck('deferred', { started_at: STARTED, progress: PROGRESS });
    await db.exec(readRollback(`${MIGRATION}.revert.sql`));
    const { rows } = await db.query<{
      progress: unknown;
      started_at: unknown;
      deferred_until: unknown;
    }>('select progress, started_at, deferred_until from public.checks where id = $1', [kept]);
    expect(rows[0]).toEqual({
      progress: null,
      started_at: null,
      deferred_until: expect.anything(),
    });
    expect(await refusedBy('deferred', { started_at: STARTED })).toBe('checks_not_started');
    expect(await refusedBy('deferred', { started_at: STARTED, progress: PROGRESS })).not.toBeNull();
    // fail_check is as before: a deferred check is not failed.
    const waiting = await insertCheck('deferred', {});
    const { rows: f } = await db.query<{ moved: boolean }>(
      `select public.fail_check($1::uuid, 'canceled') as moved`,
      [waiting],
    );
    expect(f[0]!.moved).toBe(false);
  }, 120_000);
});
