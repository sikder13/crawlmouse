import type { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckRequested } from '../../../../../../inngest/check-events';
import { persistAll } from '../../../../../../inngest/check';
import { applyAllMigrations, freshDb } from '../../../../__tests__/helpers/pglite-migrations';
import { applyStagedPersist } from '../../../../__tests__/helpers/staged-persist-fixture';
import { putJson } from '../evidence';
import { loadCheck } from '../load';
import { LEASE_ROW, LEASE_S, PIECE_CUT, persistCalls } from '../persist';
import { failSave, replay, replayDeps, storeBuilt } from '../test-support/failed-save';
import { largeBuiltInput, largeBuiltSeed } from '../test-support/large-built';
import { memoryEvidenceStore } from '../test-support/memory-evidence';
import { pgliteCheckReader, pglitePersistDb, seedRunningCheck } from '../test-support/pglite';
import { sqlPipelineStore } from '../test-support/sql-store';
import type { StepDeps } from './deps';
import { finishSteps } from './finish';
import { failReplay } from './replay';
import { pathOf } from './stored';

// The step bodies read the hide switch, which is server-only.
vi.mock('server-only', () => ({}));

/**
 * QA B2 on #219: a check of more than PIECES_PER_STEP pieces persisted through the real wiring, the
 * Inngest loop (`persistAll`, inngest/check.ts) driving the real persist step (steps/finish.ts) over
 * PGlite, so a step that starts from the wrong piece or drops `next` fails here. `run` runs each
 * step's body at once and records its id, as Inngest does on the step's first invocation.
 *
 * And issue #492's replay through its real wiring: `runReplay` (inngest/check-replay.ts) driving the
 * real steps (steps/replay.ts) over PGlite and an evidence store.
 */

const PAGES = 2_000;
/** Enough edges that the rows are more than one step's pieces at this release's cut. */
const EDGES = 80_000;

let base: PGlite;
let db: PGlite;
beforeAll(async () => {
  base = await freshDb();
  await applyAllMigrations(base);
  await applyStagedPersist(base);
}, 180_000);
afterAll(async () => {
  await base?.close();
});
beforeEach(async () => {
  db = (await base.clone()) as PGlite;
});
afterEach(async () => {
  await db.close();
});

describe('the persist steps, through persistAll and finish.ts', () => {
  it('a check of more than PIECES_PER_STEP pieces waits its turn, takes a step from where each stopped, and stores every row', async () => {
    const { site, check } = largeBuiltSeed();
    await seedRunningCheck(db, site, check);
    const input = largeBuiltInput(PAGES, EDGES);
    const pieces = persistCalls(input).pieces.length;
    expect(pieces, 'anti-vacuity: more than one step of pieces').toBeGreaterThan(PIECE_CUT.perStep);
    const event: CheckRequested = {
      checkId: check.id,
      siteId: site.id,
      accountId: site.account_id,
      host: site.host,
      homepageUrl: `https://${site.host}/`,
      trigger: check.trigger,
      pageCap: PAGES,
    };
    const evidence = memoryEvidenceStore();
    await putJson(evidence, pathOf(event, 'built'), {
      built: input.built,
      vantage: [...input.vantage],
      read: input.read,
      cut: PIECE_CUT,
    });
    const deps = { evidence, persistDb: pglitePersistDb(db) } as unknown as StepDeps;
    const ids: string[] = [];
    const run = <T>(id: string, fn: () => Promise<T>): Promise<T> => {
      ids.push(id);
      return fn();
    };
    // Issue #574: another audit's big save is writing when this one starts, and ends as it sleeps.
    const until = Math.floor(Date.now() / 1000) + LEASE_S;
    expect(await deps.persistDb.takeSaveLease(until - LEASE_S, until)).toBe(true);
    const stored = async () =>
      (await db.query<{ n: number }>(`select count(*)::int as n from public.link_edges`)).rows[0]!
        .n;
    const sleep = async (id: string) => {
      ids.push(id);
      expect(await stored(), 'nothing is written while it waits').toBe(0);
      expect(await deps.persistDb.moveSaveLease(until, 0)).toBe(true);
    };
    const out = await persistAll({ run, sleep }, finishSteps(deps), event);
    expect(out.written).toBe(true);
    const steps = Math.ceil(pieces / PIECE_CUT.perStep);
    expect(ids).toEqual([
      'persist',
      'persist-wait-1',
      ...Array.from({ length: steps }, (_, k) => `persist-${k + 1}`),
    ]);
    // The save held its lease from step to step, and gave it back at its end.
    const { rows: lease } = await db.query<{ request_count: number }>(
      `select request_count from public.rate_limits where bucket_key = $1`,
      [LEASE_ROW.bucket_key],
    );
    expect(lease).toEqual([{ request_count: 0 }]);
    const { rows } = await db.query<{ status: string; pages: number; edges: number }>(
      `select c.status,
              (select count(*)::int from public.page_results p where p.check_id = c.id) as pages,
              (select count(*)::int from public.link_edges e where e.check_id = c.id) as edges
         from public.checks c where c.id = $1`,
      [check.id],
    );
    expect(rows[0]).toEqual({ status: input.built.check.status, pages: PAGES, edges: EDGES });
  }, 180_000);
});

describe('the replay of a check whose save failed (issue #492)', () => {
  const NOW = Date.parse('2026-12-20T10:00:00Z');

  /** A check failed persist_failed, its built file stored (unless `stored` is false), and its deps. */
  async function failedSave({ stored = true } = {}) {
    const { site, check } = largeBuiltSeed();
    await seedRunningCheck(db, site, check);
    const input = largeBuiltInput(40, 200);
    const owner = { checkId: check.id, siteId: site.id, accountId: site.account_id };
    const evidence = memoryEvidenceStore();
    // The check's other objects, which a replay neither reads nor removes.
    await putJson(evidence, pathOf(owner, 'map'), {});
    if (stored) await storeBuilt(evidence, owner, input);
    await failSave(db, check.id);
    const got: string[] = [];
    const deps = replayDeps({
      store: sqlPipelineStore(db),
      evidence: {
        ...evidence,
        get: (path) => {
          got.push(path);
          return evidence.get(path);
        },
      },
      persistDb: pglitePersistDb(db),
      now: () => NOW,
    });
    return { owner, input, evidence, deps, got };
  }

  const checkRow = async (id: string) =>
    (
      await db.query<{ row: Record<string, unknown> }>(
        `select to_jsonb(c) as row from public.checks c where id = $1`,
        [id],
      )
    ).rows[0]!.row;
  const stagedCount = async () =>
    (
      await db.query<{ n: number }>(
        `select ((select count(*) from public.persist_chunks)
               + (select count(*) from public.persist_row_slices)
               + (select count(*) from public.persist_state))::int as n`,
      )
    ).rows[0]!.n;

  it('replay saves a failed check from its stored built file without crawling', async () => {
    const { owner, input, evidence, deps, got } = await failedSave();
    expect(await checkRow(owner.checkId)).toMatchObject({
      status: 'failed',
      failure_reason: 'persist_failed',
    });
    // `replayDeps` throws if a step reads the worker, discovery or the render.
    const { result, error, ids, sent } = await replay(deps, owner.checkId);
    expect(error).toBeNull();
    const { status } = input.built.check;
    expect(result).toEqual({ status });
    expect(ids).toEqual(['open', 'persist', 'emit', 'finalize']);
    // The event a check's own run sends, under the same id.
    expect(sent).toEqual([
      {
        id: `check-finished:${owner.checkId}`,
        name: 'check.finished',
        data: { ...owner, status },
      },
    ]);
    // Of the check's stored objects it reads the built file only, and then removes it, as finalize does.
    expect(new Set(got)).toEqual(new Set([pathOf(owner, 'built')]));
    expect([...evidence.objects.keys()]).toEqual([pathOf(owner, 'map')]);
    const row = await checkRow(owner.checkId);
    expect(row).toMatchObject({
      status,
      failure_reason: null,
      persist_replay: false,
      progress: null,
      map_path: pathOf(owner, 'map'),
    });
    const loaded = await loadCheck(pgliteCheckReader(db), owner.checkId);
    expect(loaded.page_results).toHaveLength(input.built.page_results.length);
    expect(loaded.link_edges).toHaveLength(input.built.link_edges.length);
    expect(loaded.fixes).toHaveLength(input.built.fixes.length);
    expect(Date.parse(row.finished_at as string)).toBe(Date.parse(input.built.check.finished_at!));
    expect(await stagedCount()).toBe(0);
    // Asked for again, the check is no longer one that failed so.
    expect((await replay(deps, owner.checkId)).result).toEqual({
      status: 'refused',
      reason: 'not_persist_failed',
    });
    expect(await checkRow(owner.checkId)).toEqual(row);
  }, 60_000);

  it('replay without the stored file changes nothing', async () => {
    const { owner, evidence, deps } = await failedSave({ stored: false });
    const before = await checkRow(owner.checkId);
    const { result, error, ids, sent } = await replay(deps, owner.checkId);
    expect(result).toBeNull();
    // The error says which check, that it is as it was, and which file could not be read.
    expect(String(error)).toMatch(
      new RegExp(
        `replay: check ${owner.checkId} is left as it is: its stored built file ${pathOf(owner, 'built')} could not be read`,
      ),
    );
    expect(ids).toEqual(['open']);
    expect(sent).toEqual([]);
    expect(await checkRow(owner.checkId)).toEqual(before);
    expect([...evidence.objects.keys()]).toEqual([pathOf(owner, 'map')]);
    expect(await stagedCount()).toBe(0);
    // Its failure handler finds the check failed so already.
    await failReplay(deps, owner.checkId);
    expect(await checkRow(owner.checkId)).toMatchObject({
      status: 'failed',
      failure_reason: 'persist_failed',
      finished_at: before.finished_at,
    });
  });

  it('while it saves, the check runs with a progress its page can show', async () => {
    const { owner, deps } = await failedSave();
    let during: Record<string, unknown> | null = null;
    const watched = replayDeps({
      store: deps.store,
      evidence: deps.evidence,
      now: deps.now,
      persistDb: {
        ...deps.persistDb,
        finishStagedCheck: async (p) => {
          during = await checkRow(owner.checkId);
          return deps.persistDb.finishStagedCheck(p);
        },
      },
    });
    expect((await replay(watched, owner.checkId)).error).toBeNull();
    expect(during).toMatchObject({
      status: 'running',
      persist_replay: true,
      failure_reason: null,
    });
    expect((during!.progress as { steps: unknown[] }).steps).toContainEqual({
      phase: 'grading',
      state: 'now',
    });
  });

  it('a replay whose save fails gives the check its persist_failed back, and can be asked for again', async () => {
    const { owner, input, evidence, deps } = await failedSave();
    const broken = replayDeps({
      store: deps.store,
      evidence: deps.evidence,
      now: deps.now,
      persistDb: {
        ...deps.persistDb,
        flushCheckColumn: async () => {
          throw new Error('canceling statement due to statement timeout');
        },
      },
    });
    const failed = await replay(broken, owner.checkId);
    expect(String(failed.error)).toMatch(/check failed: persist_failed/);
    expect(failed.ids).toEqual(['open', 'persist']);
    expect(failed.sent).toEqual([]);
    expect(await failReplay(broken, owner.checkId)).toEqual({ failed: true });
    expect(await checkRow(owner.checkId)).toMatchObject({
      status: 'failed',
      failure_reason: 'persist_failed',
      persist_replay: false,
      progress: null,
    });
    expect(await stagedCount()).toBe(0);
    expect(evidence.objects.has(pathOf(owner, 'built'))).toBe(true);

    expect((await replay(deps, owner.checkId)).result).toEqual({
      status: input.built.check.status,
    });
  }, 60_000);

  it('an `open` retried after it put the check back to running goes on with the save', async () => {
    const { owner, input, deps } = await failedSave();
    const { replaySteps } = await import('./replay');
    // Its answer was lost: the run's next attempt starts `open` again.
    expect(await replaySteps(deps).open(owner.checkId)).toMatchObject({ opened: true });
    expect((await replay(deps, owner.checkId)).result).toEqual({
      status: input.built.check.status,
    });
  });

  it('leaves alone a check another run has, one that does not exist and one that failed otherwise', async () => {
    const { owner, deps } = await failedSave();
    await db.query(`update public.checks set failure_reason = 'stalled' where id = $1`, [
      owner.checkId,
    ]);
    const before = await checkRow(owner.checkId);
    expect((await replay(deps, owner.checkId)).result).toEqual({
      status: 'refused',
      reason: 'not_persist_failed',
    });
    expect(await failReplay(deps, owner.checkId)).toEqual({ failed: false });
    expect(await checkRow(owner.checkId)).toEqual(before);
    const none = 'c0000000-0000-4000-8000-00000000dead';
    expect((await replay(deps, none)).result).toEqual({ status: 'refused', reason: 'not_found' });
    expect(await failReplay(deps, none)).toEqual({ failed: false });
  });
});
