/**
 * The SQL store on PGlite with every migration: the statements the pipeline's race-critical calls make
 * (claim, fail, reap) and the one-statement methods, against migration 008's columns and functions;
 * and the build and persist steps over it, for the check a built check names as its previous one.
 */
import type { PGlite } from '@electric-sql/pglite';
import { buildCheck, GRADE_VERSION } from '@crawlmouse/engine/v2/pipeline';
import type { BatchResult, CrawlPage } from '@crawlmouse/types/v2';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CheckRequested } from '../../../../../inngest/check-events';
import { recordedBuild } from '../../../../../packages/engine/fixtures/v2/build/recorded';
import { applyAllMigrations, asRole, freshDb } from '../../../__tests__/helpers/pglite-migrations';
import { applyStagedPersist } from '../../../__tests__/helpers/staged-persist-fixture';
import { putJson } from './evidence';
import { REAP_AFTER_S, RESUME_GRACE_S } from './limits';
import { pageVantage, persistBuiltCheck } from './persist';
import { reapStalled, type StepDeps } from './steps';
import { finishSteps } from './steps/finish';
import { pathOf } from './steps/stored';
import { memoryEvidenceStore } from './test-support/memory-evidence';
import { pglitePersistDb, seedRunning, seedRunningCheck } from './test-support/pglite';
import { sqlPipelineStore, type SqlDb } from './test-support/sql-store';

const NOW = Date.parse('2026-11-08T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MIN = 60_000;
const PROGRESS = {
  steps: [{ phase: 'robots_and_sitemap', state: 'now' }],
  pages_crawled: 0,
  pages_estimated: null,
  links_found: 0,
  elapsed_ms: 0,
  recent_fetches: [],
};

describe('sqlPipelineStore on PGlite (migration 008)', () => {
  let template: PGlite;
  // Closed when the file ends: a PGlite holds its memory outside the JS heap until then.
  afterAll(async () => {
    await template?.close();
  });

  beforeAll(async () => {
    template = await freshDb();
    await applyAllMigrations(template);
  }, 120_000);

  /** Each test's clone, closed when the test ends. */
  const clones: PGlite[] = [];
  afterEach(async () => {
    await Promise.all(clones.splice(0).map((c) => c.close()));
  });

  /** A fresh database, and the store over it as the service role, one transaction per call. */
  async function fresh() {
    const db = (await template.clone()) as PGlite;
    clones.push(db);
    const sql: SqlDb = {
      query: (text, params) => asRole(db, 'service_role', null, (tx) => tx.query(text, params)),
    };
    return { db, store: sqlPipelineStore(sql) };
  }

  async function site(db: PGlite, host = 'example.com'): Promise<string> {
    const { rows } = await db.query<{ id: string }>(
      `insert into public.sites (host) values ($1) returning id`,
      [host],
    );
    return rows[0]!.id;
  }

  async function check(
    db: PGlite,
    siteId: string,
    s: { status: 'queued' | 'running'; heartbeat: string | null; queued?: string; run?: string },
  ): Promise<string> {
    const running = s.status === 'running';
    const { rows } = await db.query<{ id: string }>(
      `insert into public.checks
         (site_id, status, trigger, grade_version, queued_at, started_at, progress, inngest_run_id, heartbeat_at)
       values ($1, $2, 'manual', '2.0.0', $3, $4, $5::jsonb, $6, $7) returning id`,
      [
        siteId,
        s.status,
        s.queued ?? ago(60 * MIN),
        running ? ago(50 * MIN) : null,
        running ? JSON.stringify(PROGRESS) : null,
        s.run ?? null,
        s.heartbeat,
      ],
    );
    return rows[0]!.id;
  }

  const statusOf = async (db: PGlite, id: string) =>
    (
      await db.query<{ status: string; failure_reason: string | null }>(
        `select status, failure_reason from public.checks where id = $1`,
        [id],
      )
    ).rows[0]!;

  it('claims a queued check once, again for the same run, and not for another', async () => {
    const { db, store } = await fresh();
    const id = await check(db, await site(db), { status: 'queued', heartbeat: ago(0) });
    expect(await store.claim(id, 'run-1', PROGRESS as never)).toBe('claimed');
    expect(await store.claim(id, 'run-1', PROGRESS as never)).toBe('claimed');
    expect(await store.claim(id, 'run-2', PROGRESS as never)).toBe('gone');
    expect((await statusOf(db, id)).status).toBe('running');
    expect(await store.checkOfRun('run-1')).toEqual({ checkId: id, siteId: expect.any(String) });
  });

  it('reads the site a check belongs to', async () => {
    const { db, store } = await fresh();
    const s = await site(db);
    const id = await check(db, s, { status: 'queued', heartbeat: ago(0) });
    expect(await store.siteOf(id)).toBe(s);
    expect(await store.siteOf('c0000000-0000-4000-8000-00000000dead')).toBeNull();
  });

  it('answers site_busy while another check of the site runs', async () => {
    const { db, store } = await fresh();
    const s = await site(db);
    const a = await check(db, s, { status: 'queued', heartbeat: ago(0) });
    const b = await check(db, s, { status: 'queued', heartbeat: ago(0) });
    expect(await store.claim(a, 'run-a', PROGRESS as never)).toBe('claimed');
    expect(await store.claim(b, 'run-b', PROGRESS as never)).toBe('site_busy');
  });

  it('fails a check once, by its id or by its run', async () => {
    const { db, store } = await fresh();
    const s = await site(db);
    const a = await check(db, s, { status: 'queued', heartbeat: ago(0) });
    expect(await store.fail(a, 'paused', null)).toBe(true);
    expect(await store.fail(a, 'internal', null)).toBe(false);
    expect(await statusOf(db, a)).toEqual({ status: 'failed', failure_reason: 'paused' });
    const b = await check(db, s, { status: 'running', heartbeat: ago(0), run: 'run-b' });
    expect(await store.fail(null, 'canceled', 'run-b')).toBe(true);
    expect(await statusOf(db, b)).toEqual({ status: 'failed', failure_reason: 'canceled' });
  });

  // Row 17: a full render is taken once per check against the plan's limit, and given back by the
  // check alone, whichever account took it.
  it('takes a full render once per check, and gives it back by the check', async () => {
    const { db, store } = await fresh();
    const { rows: u } = await db.query<{ id: string }>(
      `insert into auth.users (id, email) values (gen_random_uuid(), 'full@example.com') returning id`,
    );
    const { rows: a } = await db.query<{ id: string }>(
      `select default_account_id as id from public.users where id = $1`,
      [u[0]!.id],
    );
    const account = a[0]!.id;
    const one = '11111111-1111-4111-8111-111111111111';
    const two = '22222222-2222-4222-8222-222222222222';
    expect(await store.takeFullRender(account, one, 1)).toBe(true);
    expect(await store.takeFullRender(account, one, 1)).toBe(true);
    expect(await store.takeFullRender(account, two, 1)).toBe(false);
    await store.giveBackFullRender(one);
    await store.giveBackFullRender(one);
    expect(await store.takeFullRender(account, two, 1)).toBe(true);
    // A check that took none gives nothing back.
    await store.giveBackFullRender('33333333-3333-4333-8333-333333333333');
    const { rows: n } = await db.query<{ n: number }>(
      `select count(*)::int as n from public.full_render_uses where account_id = $1`,
      [account],
    );
    expect(n[0]!.n).toBe(1);
  });

  // F-260: a check a worker deploy met is queued again for its one retry run.
  it('requeues a check running under its run: queued as the constraints ask, its rows kept for the step, then deleted, then claimable', async () => {
    const { db, store } = await fresh();
    const s = await site(db);
    const id = await check(db, s, { status: 'running', heartbeat: ago(10 * MIN), run: 'run-1' });
    for (const batch of [1, 2]) {
      await db.query(
        `insert into public.crawl_batches (check_id, batch, kind, nonce, status, posted_at)
         values ($1, $2, 'crawl', $3, 'posted', now())`,
        [id, batch, `nonce-requeue-${batch}-0000`],
      );
    }
    const at = new Date(NOW).toISOString();
    expect(await store.requeue(id, 'run-2', at)).toBe(false);
    expect((await statusOf(db, id)).status).toBe('running');
    expect(await store.requeue(id, 'run-1', at)).toBe(true);
    const row = (
      await db.query<Record<string, unknown>>(
        `select status, started_at, progress, inngest_run_id, heartbeat_at from public.checks where id = $1`,
        [id],
      )
    ).rows[0]!;
    expect(row).toMatchObject({
      status: 'queued',
      started_at: null,
      progress: null,
      inngest_run_id: null,
    });
    expect(new Date(row.heartbeat_at as string).toISOString()).toBe(at);
    // The rows stay until the step has removed their stored results, so they can still be named.
    expect((await store.batches(id)).map((b) => b.batch)).toEqual([1, 2]);
    await store.deleteBatches(id);
    const left = await db.query(`select 1 from public.crawl_batches where check_id = $1`, [id]);
    expect(left.rows).toEqual([]);
    // A retried step finds it queued with no run, and answers true again.
    expect(await store.requeue(id, 'run-1', at)).toBe(true);
    // The retry run claims it as any queued check.
    expect(await store.claim(id, 'run-retry', PROGRESS as never)).toBe('claimed');
    // A check that has ended is not requeued.
    expect(await store.fail(id, 'internal', null)).toBe(true);
    expect(await store.requeue(id, 'run-retry', at)).toBe(false);
  });

  // Issue #492: a replay whose run died leaves its check running with persist_replay set.
  it('reaps a replay that stopped moving as persist_failed, so it can be replayed again, and deletes what it staged', async () => {
    const { db, store } = await fresh();
    await applyStagedPersist(db);
    const replayed = await check(db, await site(db, 'a.test'), {
      status: 'running',
      heartbeat: ago(REAP_AFTER_S * 1000 + MIN),
    });
    const crashed = await check(db, await site(db, 'b.test'), {
      status: 'running',
      heartbeat: ago(REAP_AFTER_S * 1000 + MIN),
      run: 'run-1',
    });
    await pglitePersistDb(db).stageCheckRows(replayed, 'changes', 0, []);
    await db.query(`update public.checks set persist_replay = true where id = $1`, [replayed]);
    const reaped = await reapStalled(store, () => NOW);
    expect(new Map(reaped.map((r) => [r.checkId, r.reason]))).toEqual(
      new Map([
        [replayed, 'persist_failed'],
        [crashed, 'stalled'],
      ]),
    );
    expect(await statusOf(db, replayed)).toEqual({
      status: 'failed',
      failure_reason: 'persist_failed',
    });
    expect(await pglitePersistDb(db).replayState(replayed)).toMatchObject({
      persist_replay: false,
    });
    expect((await db.query(`select 1 from public.persist_chunks`)).rows).toEqual([]);
  });

  // R1: a check that would end partial waits, keeping what it did, and later resumes by itself.
  it('defers a check running under its run, keeping its start, progress and batch rows; resumes it to queued, then claimable', async () => {
    const { db, store } = await fresh();
    const s = await site(db);
    const id = await check(db, s, { status: 'running', heartbeat: ago(10 * MIN), run: 'run-1' });
    for (const batch of [1, 2]) {
      await db.query(
        `insert into public.crawl_batches (check_id, batch, kind, nonce, status, posted_at)
         values ($1, $2, 'crawl', $3, 'posted', now())`,
        [id, batch, `nonce-defer-${batch}-00000`],
      );
    }
    const at = new Date(NOW).toISOString();
    const until = new Date(NOW + 60 * MIN).toISOString();
    const row = async () =>
      (
        await db.query<Record<string, unknown>>(
          `select status, started_at, progress, inngest_run_id, heartbeat_at, deferred_until
             from public.checks where id = $1`,
          [id],
        )
      ).rows[0]!;
    // Another run's check is not deferred.
    expect(await store.defer(id, 'run-2', until, at)).toBe(false);
    expect((await row()).status).toBe('running');
    expect(await store.defer(id, 'run-1', until, at)).toBe(true);
    const deferred = await row();
    expect(deferred).toMatchObject({
      status: 'deferred',
      inngest_run_id: null,
      progress: PROGRESS,
    });
    expect(new Date(deferred.started_at as string).toISOString()).toBe(ago(50 * MIN));
    expect(new Date(deferred.deferred_until as string).toISOString()).toBe(until);
    expect(new Date(deferred.heartbeat_at as string).toISOString()).toBe(at);
    expect((await store.batches(id)).map((b) => b.batch)).toEqual([1, 2]);
    // A retried step finds it deferred until the same time, and answers true again.
    expect(await store.defer(id, 'run-1', until, at)).toBe(true);
    // The reaper does not take a deferred check, however old its heartbeat.
    expect(await store.reap(new Date(NOW + 24 * 60 * MIN).toISOString())).toEqual([]);
    // The continuation's run resumes it: queued as the constraints ask, its rows kept.
    expect(await store.resume(id, at)).toBe(true);
    expect(await row()).toMatchObject({
      status: 'queued',
      started_at: null,
      progress: null,
      inngest_run_id: null,
      deferred_until: null,
    });
    expect((await store.batches(id)).map((b) => b.batch)).toEqual([1, 2]);
    expect(await store.resume(id, at)).toBe(true);
    expect(await store.claim(id, 'run-continue', PROGRESS as never)).toBe('claimed');
    // A check that has ended is neither deferred nor resumed.
    expect(await store.fail(id, 'internal', null)).toBe(true);
    expect(await store.defer(id, 'run-continue', until, at)).toBe(false);
    expect(await store.resume(id, at)).toBe(false);
  });

  // R1 step 5: `checksPerSiteDay` is counted by request_capped_check over the site's check rows
  // queued in the last 24 hours (migration 20261124000001). A continuation is the same row, deferred
  // and resumed: it writes no row and leaves queued_at alone, so it takes no slot, and no global one.
  it('counts a check its continuations run under once against the daily cap, and takes no global slot for them', async () => {
    const { db, store } = await fresh();
    const { rows: acc } = await db.query<{ id: string }>(
      `insert into public.accounts (kind, state, tier, seat_limit, site_limit, state_history)
       values ('agency', 'free', 'free', 5, 5, '[{"state":"free","since":"2026-11-01T00:00:00.000Z"}]'::jsonb)
       returning id`,
    );
    const account = acc[0]!.id;
    const prod = (
      await db.query<{ id: string }>(
        `insert into public.sites (host, account_id) values ('prod.example', $1) returning id`,
        [account],
      )
    ).rows[0]!.id;
    const staging = (
      await db.query<{ id: string }>(
        `insert into public.sites (host, account_id, staging_of_site_id)
         values ('staging.example', $1, $2) returning id`,
        [account, prod],
      )
    ).rows[0]!.id;
    // request_capped_check compares with the database's now(), so these times are the real clock's.
    const now = Date.now();
    const realIso = (ms: number) => new Date(ms).toISOString();
    const slot = { bucket: 'global:audits:day', window_start: realIso(now - 60 * MIN), limit: 100 };
    const request = async (id: string, queuedAt: string) =>
      (
        await asRole(db, 'service_role', null, (tx) =>
          tx.query<{ out: { outcome: string; next_allowed_at?: string } }>(
            `select public.request_capped_check($1::jsonb, $2, $3::jsonb) as out`,
            [
              JSON.stringify({
                id,
                site_id: staging,
                trigger: 'deploy',
                grade_version: '2.0.0',
                queued_at: queuedAt,
                heartbeat_at: queuedAt,
                expires_at: null,
              }),
              2,
              JSON.stringify(slot),
            ],
          ),
        )
      ).rows[0]!.out;
    const globalTaken = async () =>
      (
        await db.query<{ n: number }>(
          `select coalesce(sum(request_count), 0)::int as n from public.rate_limits
            where bucket_key = $1`,
          [slot.bucket],
        )
      ).rows[0]!.n;

    const first = '00000000-0000-4000-8000-0000000000b1';
    const firstQueued = realIso(now - 30 * MIN);
    expect(await request(first, firstQueued)).toEqual({ outcome: 'created' });
    expect(await globalTaken()).toBe(1);
    // The first run, then its two continuations: each claims, the first two defer, each resumes.
    const at = realIso(now);
    expect(await store.claim(first, 'run-1', PROGRESS as never)).toBe('claimed');
    for (const n of [1, 2]) {
      expect(await store.defer(first, `run-${n}`, realIso(now + n * 60 * MIN), at)).toBe(true);
      expect(await store.resume(first, at)).toBe(true);
      expect(await store.claim(first, `run-${n + 1}`, PROGRESS as never)).toBe('claimed');
    }
    const { rows: kept } = await db.query<{ n: number; queued_at: string }>(
      `select count(*)::int as n, min(queued_at)::text as queued_at from public.checks
        where site_id = $1`,
      [staging],
    );
    expect(kept[0]!.n).toBe(1);
    expect(new Date(kept[0]!.queued_at).toISOString()).toBe(firstQueued);
    expect(await globalTaken()).toBe(1);

    // Under a cap of 2 the site has one slot left: one more check is written, a third is capped,
    // and its next slot is 24 hours after the first check's own queueing.
    const second = '00000000-0000-4000-8000-0000000000b2';
    const third = '00000000-0000-4000-8000-0000000000b3';
    expect(await request(second, realIso(now - 10 * MIN))).toEqual({ outcome: 'created' });
    expect(await request(third, realIso(now - 5 * MIN))).toEqual({
      outcome: 'capped',
      next_allowed_at: realIso(Date.parse(firstQueued) + 24 * 60 * MIN),
    });
    expect(await globalTaken()).toBe(2);
  });

  it('reaps a heartbeat older than REAP_AFTER_S, not one exactly that old or a second younger (D13)', async () => {
    const { db, store } = await fresh();
    const R = REAP_AFTER_S * 1000;
    const young = await check(db, await site(db, 'a.test'), {
      status: 'running',
      heartbeat: ago(R - 1_000),
      run: 'r1',
    });
    const edge = await check(db, await site(db, 'b.test'), {
      status: 'running',
      heartbeat: ago(R),
      run: 'r2',
    });
    const old = await check(db, await site(db, 'c.test'), {
      status: 'running',
      heartbeat: ago(R + 1_000),
      run: 'r3',
    });
    const never = await check(db, await site(db, 'd.test'), {
      status: 'queued',
      heartbeat: null,
      queued: ago(R + MIN),
    });
    await store.upsertBatch({
      check_id: old,
      batch: 1,
      kind: 'crawl',
      nonce: 'n'.repeat(24),
      posted_at: ago(R + 10 * MIN),
      summary: { urls: 1, max_seconds: 60 },
    });
    const reaped = await reapStalled(store, () => NOW);
    expect(reaped.map((r) => [r.checkId, r.reason]).sort()).toEqual(
      [
        [old, 'stalled'],
        [never, 'not_started'],
      ].sort(),
    );
    expect((await statusOf(db, young)).status).toBe('running');
    expect((await statusOf(db, edge)).status).toBe('running');
    expect(await statusOf(db, old)).toEqual({ status: 'failed', failure_reason: 'stalled' });
    expect((await store.batch(old, 1))!.status).toBe('released');
  });

  // R1 gap 2b: a deferred check's continuation is a future-dated event. One that never arrives
  // would leave the check deferred for good, its page reading "resuming shortly".
  it('fails not_resumed a deferred check its continuation has not resumed RESUME_GRACE_S after its resume time, not one exactly that late or a second less', async () => {
    const { db, store } = await fresh();
    const G = RESUME_GRACE_S * 1000;
    const at = ago(2 * 60 * MIN);
    const deferredUntil = async (host: string, until: string) => {
      const run = `run-${host}`;
      const id = await check(db, await site(db, host), { status: 'running', heartbeat: at, run });
      expect(await store.defer(id, run, until, at)).toBe(true);
      return id;
    };
    const lost = await deferredUntil('lost.test', ago(G + 1_000));
    const edge = await deferredUntil('edge.test', ago(G));
    const late = await deferredUntil('late.test', ago(G - 1_000));
    const ahead = await deferredUntil('ahead.test', ago(-60 * MIN));
    await store.upsertBatch({
      check_id: lost,
      batch: 3,
      kind: 'crawl',
      nonce: 'l'.repeat(24),
      posted_at: at,
      summary: { urls: 1, max_seconds: 60 },
    });
    const lostSite = await store.siteOf(lost);

    expect(await reapStalled(store, () => NOW)).toEqual([
      { checkId: lost, siteId: lostSite, reason: 'not_resumed' },
    ]);
    const row = (
      await db.query<Record<string, unknown>>(
        `select status, failure_reason, deferred_until, progress, finished_at, started_at
           from public.checks where id = $1`,
        [lost],
      )
    ).rows[0]!;
    expect(row).toMatchObject({
      status: 'failed',
      failure_reason: 'not_resumed',
      deferred_until: null,
      progress: null,
    });
    expect(row.finished_at).not.toBeNull();
    expect(new Date(row.started_at as string).toISOString()).toBe(ago(50 * MIN));
    expect((await store.batch(lost, 3))!.status).toBe('released');
    for (const id of [edge, late, ahead]) expect((await statusOf(db, id)).status).toBe('deferred');
    // The next run of the reaper takes nothing it took before.
    expect(await reapStalled(store, () => NOW)).toEqual([]);
    // A continuation that arrives after all finds the check ended, and resumes nothing.
    expect(await store.resume(lost, ago(0))).toBe(false);
  });

  it('reads the deferred checks whose resume time is before a cutoff, and no other status', async () => {
    const { db, store } = await fresh();
    const s = await site(db);
    const deferred = await check(db, s, { status: 'running', heartbeat: ago(0), run: 'run-d' });
    expect(await store.defer(deferred, 'run-d', ago(10 * MIN), ago(70 * MIN))).toBe(true);
    // Queued and running checks with old heartbeats are the stalled reaper's, not this read's.
    await check(db, await site(db, 'q.test'), { status: 'queued', heartbeat: ago(10 * 60 * MIN) });
    await check(db, await site(db, 'r.test'), {
      status: 'running',
      heartbeat: ago(10 * 60 * MIN),
      run: 'run-r',
    });
    expect(await store.unresumed(ago(10 * MIN - 1))).toEqual([deferred]);
    expect(await store.unresumed(ago(10 * MIN))).toEqual([]);
  });

  it('upserts a batch row over an earlier attempt, and ends it only while posted', async () => {
    const { db, store } = await fresh();
    const id = await check(db, await site(db), { status: 'running', heartbeat: ago(0), run: 'r' });
    const posted = { check_id: id, batch: 1, kind: 'crawl' as const, posted_at: ago(0) };
    await store.upsertBatch({
      ...posted,
      nonce: 'a'.repeat(24),
      summary: { urls: 3, max_seconds: 90 },
    });
    await store.upsertBatch({
      ...posted,
      nonce: 'b'.repeat(24),
      summary: { urls: 3, max_seconds: 80 },
    });
    expect(await store.batches(id)).toHaveLength(1);
    expect(await store.batch(id, 1)).toMatchObject({ nonce: 'b'.repeat(24), status: 'posted' });
    await store.endBatch(id, 1, {
      status: 'done',
      finished_at: ago(0),
      summary: { pages: 3 },
      result_path: 'anon/x/y/batch-1.json.gz',
    });
    await store.endBatch(id, 1, { status: 'failed', finished_at: ago(0) });
    expect(await store.batch(id, 1)).toMatchObject({
      status: 'done',
      summary: { pages: 3 },
      result_path: 'anon/x/y/batch-1.json.gz',
    });
    // A done batch is not posted again (correctness 3): its stored result stays where its row says.
    await expect(
      store.upsertBatch({
        ...posted,
        nonce: 'c'.repeat(24),
        summary: { urls: 3, max_seconds: 70 },
      }),
    ).rejects.toThrow('is done; it is not posted again');
    expect(await store.batch(id, 1)).toMatchObject({
      status: 'done',
      nonce: 'b'.repeat(24),
      result_path: 'anon/x/y/batch-1.json.gz',
    });
  });

  it('inserts a queued check once by id, and reads the request site', async () => {
    const { db, store } = await fresh();
    const s = await site(db);
    const row = {
      id: '0b6a5a52-90b1-8c1e-9c56-2d0e3a7f6b11',
      site_id: s,
      trigger: 'manual' as const,
      grade_version: '2.0.0',
      queued_at: ago(0),
      heartbeat_at: ago(0),
      expires_at: null,
    };
    expect(await store.insertQueued(row)).toBe(true);
    expect(await store.insertQueued(row)).toBe(false);
    expect(await store.requestSite(s)).toEqual({
      id: s,
      account_id: null,
      host: 'example.com',
      next_check_at: null,
    });
  });

  it('writes progress and the heartbeat on a running check only', async () => {
    const { db, store } = await fresh();
    const s = await site(db);
    const queued = await check(db, s, { status: 'queued', heartbeat: ago(10 * MIN) });
    await store.progress(queued, PROGRESS as never, ago(0));
    const { rows } = await db.query<{ progress: unknown }>(
      `select progress from public.checks where id = $1`,
      [queued],
    );
    expect(rows[0]!.progress).toBeNull();
  });

  /**
   * A copy of check `from` under `id`, queued, started (when it was queued, unless given) and finished
   * at the times given, graded under `grade_version` when given: every column the table does not
   * generate, so the copy is a graded check as the persisted one is.
   */
  async function copyCheck(
    db: PGlite,
    from: string,
    id: string,
    at: {
      queued: string;
      started?: string;
      finished: string;
      grade_version?: string;
      status?: 'finished' | 'partial';
    },
  ): Promise<void> {
    const { rows } = await db.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'checks' and is_generated = 'NEVER'
        order by ordinal_position`,
    );
    const set: Record<string, string> = {
      id: '$2::uuid',
      queued_at: '$3::timestamptz',
      started_at: 'coalesce($5::timestamptz, $3::timestamptz)',
      finished_at: '$4::timestamptz',
      grade_version: 'coalesce($6::text, grade_version)',
      status: 'coalesce($7::text, status)',
    };
    const cols = rows.map((r) => r.column_name);
    await db.query(
      `insert into public.checks (${cols.join(', ')})
       select ${cols.map((c) => set[c] ?? c).join(', ')} from public.checks where id = $1`,
      [
        from,
        id,
        at.queued,
        at.finished,
        at.started ?? null,
        at.grade_version ?? null,
        at.status ?? null,
      ],
    );
  }

  /** The recorded check, built and persisted as the site's first: what a later check is diffed with. */
  async function persistRecorded(db: PGlite) {
    const input = recordedBuild();
    const built = buildCheck(input);
    await seedRunningCheck(db, input.site, input.check);
    const crawl = (input.batches as BatchResult[]).flatMap((b): CrawlPage[] =>
      b.kind === 'crawl' ? b.pages : [],
    );
    await persistBuiltCheck(pglitePersistDb(db), {
      built,
      vantage: pageVantage(crawl),
      map_path: null,
      read: [],
    });
    return { input, built };
  }

  const shift = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();

  it('takes the diff baseline as the site’s check that finished last, in whatever order the checks were queued (correctness 4)', async () => {
    const { db, store } = await fresh();
    const { built } = await persistRecorded(db);
    const newer = built.check;
    const H = 60 * MIN;
    const at = shift;
    // `before` was queued and finished before `newer`; `after` was queued after `newer` and finished
    // before it; `older` was queued before both and claims only now, after `newer` has finished.
    const before = 'b0000000-0000-4000-8000-0000000000f1';
    await copyCheck(db, newer.id, before, {
      queued: at(newer.queued_at, -2 * H),
      finished: at(newer.finished_at!, -H),
    });
    const after = 'b0000000-0000-4000-8000-0000000000f3';
    await copyCheck(db, newer.id, after, {
      queued: at(newer.queued_at, MIN),
      finished: at(newer.finished_at!, -MIN),
    });
    const older = await check(db, newer.site_id, {
      status: 'running',
      heartbeat: ago(0),
      queued: at(newer.queued_at, -H),
      run: 'run-older',
    });
    // By queue order the graded check last queued is `after`; by finish order it is `newer`.
    expect((await store.previousGraded(newer.site_id, older))?.check.id).toBe(newer.id);
    expect((await store.previousGraded(newer.site_id, newer.id))?.check.id).toBe(after);
    expect((await store.previousGraded(newer.site_id, after))?.check.id).toBe(newer.id);
  }, 60_000);

  it("takes each family's baseline as the latest check whose job finished (owner rule R3)", async () => {
    const { db, store } = await fresh();
    const { built } = await persistRecorded(db);
    const done = built.check;
    // Later than `done`: a check whose crawl finished and whose crawler tests did not.
    const partial = 'b0000000-0000-4000-8000-0000000000f4';
    await copyCheck(db, done.id, partial, {
      queued: shift(done.queued_at, MIN),
      finished: shift(done.finished_at!, 60 * MIN),
      status: 'partial',
    });
    await db.query(
      `update public.checks set diff_inputs = jsonb_set(diff_inputs, '{jobs}', '{"crawl": true, "crawler_tests": false}'),
         coverage = jsonb_set(coverage, '{jobs}', '{"crawl": true, "crawler_tests": false}') where id = $1`,
      [partial],
    );
    const next = await check(db, done.site_id, {
      status: 'running',
      heartbeat: ago(0),
      queued: shift(done.queued_at, 2 * MIN),
      run: 'run-next',
    });
    expect((await store.previousGraded(done.site_id, next))?.check.id).toBe(partial);
    const b = await store.baselines(done.site_id, next);
    expect([b.crawl?.check.id, b.crawler_tests?.check.id, b.complete?.check.id]).toEqual([
      partial,
      done.id,
      done.id,
    ]);
  }, 60_000);

  it('reads the jobs of a partial check stored before them off its pages: a sampled page with no crawler test', async () => {
    const { db, store } = await fresh();
    const { built } = await persistRecorded(db);
    const done = built.check;
    const old = 'b0000000-0000-4000-8000-0000000000f5';
    await copyCheck(db, done.id, old, {
      queued: shift(done.queued_at, MIN),
      finished: shift(done.finished_at!, 60 * MIN),
      status: 'partial',
    });
    // Stored before jobs were recorded: neither diff_inputs nor coverage holds them.
    await db.query(
      `update public.checks set diff_inputs = diff_inputs - 'jobs', coverage = coverage - 'jobs' where id = $1`,
      [old],
    );
    // Copy one sampled page of the finished check to the old one, untested.
    await db.query(
      `insert into public.page_results select (jsonb_populate_record(null::public.page_results,
         to_jsonb(p) || jsonb_build_object('id', gen_random_uuid(), 'check_id', $2::uuid, 'crawlers_reached', null))).*
         from public.page_results p where p.check_id = $1 and p.sampled limit 1`,
      [done.id, old],
    );
    const next = await check(db, done.site_id, {
      status: 'running',
      heartbeat: ago(0),
      queued: shift(done.queued_at, 2 * MIN),
      run: 'run-next',
    });
    const side = await store.previousGraded(done.site_id, next);
    expect(side?.check.id).toBe(old);
    // Without the untested page it would read as both finished, and be trusted with neither.
    expect(side?.jobs).toEqual({ crawl: true, crawler_tests: false });
  }, 60_000);

  it('writes the diff baseline as the check’s previous_check_id, on its row and on its changes (correctness 1)', async () => {
    const { db, store } = await fresh();
    const { input, built } = await persistRecorded(db);
    const first = built.check;
    const siteId = first.site_id;
    const H = 60 * MIN;
    // `baseline` was queued before the first check and ran after it, under an earlier grading, so it
    // is the check that finished last and the diff writes one baseline row about it. `failed` was
    // queued after both: the latest other check by queue time, and not a graded one.
    const baseline = 'b0000000-0000-4000-8000-0000000000f2';
    await copyCheck(db, first.id, baseline, {
      queued: shift(first.queued_at, -H),
      started: shift(first.finished_at!, 10 * MIN),
      finished: shift(first.finished_at!, H),
      grade_version: '1.0.0',
    });
    const failed = await check(db, siteId, {
      status: 'queued',
      heartbeat: null,
      queued: shift(first.queued_at, 2 * H),
    });
    expect(await store.fail(failed, 'internal', null)).toBe(true);
    const current = 'b0000000-0000-4000-8000-0000000000c3';
    await seedRunning(db, {
      id: current,
      site_id: siteId,
      trigger: 'manual',
      grade_version: GRADE_VERSION,
      queued_at: shift(first.queued_at, 3 * H),
      started_at: shift(first.queued_at, 3 * H),
      expires_at: null,
    });
    // The vector the two rules this replaces differ on: by queue time, any status, the previous check
    // is `failed`; by queue time among graded checks it is the first check; by finish it is `baseline`.
    const latestBy = async (order: string, graded: boolean) =>
      (
        await db.query<{ id: string }>(
          `select id from public.checks where site_id = $1 and id <> $2
              ${graded ? `and status in ('finished', 'partial')` : ''}
            order by ${order} desc limit 1`,
          [siteId, current],
        )
      ).rows[0]!.id;
    expect(await latestBy('queued_at', false)).toBe(failed);
    expect(await latestBy('queued_at', true)).toBe(first.id);
    expect(await latestBy('finished_at', true)).toBe(baseline);

    // The check's evidence as its batches left it: the recorded crawl, renamed to this check. The
    // access batches are left out: their tests' ids are the first check's, which the table holds.
    const event: CheckRequested = {
      checkId: current,
      siteId,
      accountId: null,
      host: input.site.host,
      homepageUrl: input.homepage_url,
      trigger: 'manual',
      pageCap: input.check.page_cap,
      // With no access batch the check is partial; as its last continuation it is persisted now (R1).
      continuation: { n: 2, firstBatch: 1 },
    };
    const evidence = memoryEvidenceStore();
    await putJson(evidence, pathOf(event, 'seeds'), input.seeds);
    await putJson(evidence, pathOf(event, 'render'), null);
    const batches = (
      JSON.parse(JSON.stringify(input.batches).replaceAll(first.id, current)) as BatchResult[]
    ).filter((b) => b.kind === 'crawl');
    for (const [k, b] of batches.entries()) {
      const n = k + 1;
      const path = pathOf(event, `batch-${n}`);
      await putJson(evidence, path, b);
      const posted = shift(first.queued_at, 3 * H + n * MIN);
      await store.upsertBatch({
        check_id: current,
        batch: n,
        kind: b.kind,
        nonce: 'n'.repeat(24),
        posted_at: posted,
        summary: { urls: 1, max_seconds: 60 },
      });
      await store.endBatch(current, n, {
        status: 'done',
        finished_at: posted,
        summary: {},
        result_path: path,
      });
    }
    const steps = finishSteps({
      store,
      evidence,
      persistDb: pglitePersistDb(db),
      now: () => Date.parse(shift(first.queued_at, 4 * H)),
      env: { VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40) },
    } as unknown as StepDeps);
    const started = Date.parse(shift(first.queued_at, 3 * H));
    await steps.build(event, {
      startedAt: started,
      pageCap: 500,
      crawlFrom: started,
      pagesCrawled: 0,
      linksFound: 0,
      release: null,
      busyMs: 0,
      busyBeforeCrawlMs: 0,
      waitingSince: null,
      discovered: null,
    });
    expect(await steps.persist(event)).toEqual({ written: true, next: null });

    const row = await db.query<{ previous_check_id: string | null }>(
      `select previous_check_id from public.checks where id = $1`,
      [current],
    );
    const changes = await db.query<{ kind: string; previous_check_id: string | null }>(
      `select kind, previous_check_id from public.changes where check_id = $1`,
      [current],
    );
    expect(row.rows).toEqual([{ previous_check_id: baseline }]);
    expect(changes.rows).toEqual([{ kind: 'baseline', previous_check_id: baseline }]);
  }, 60_000);
});
