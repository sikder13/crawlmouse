import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { PGlite } from '@electric-sql/pglite';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildCheck } from '@crawlmouse/engine/v2/pipeline';
import { recordedBuild } from '../../packages/engine/fixtures/v2/build/recorded';
import { applyAllMigrations, freshDb } from '../../apps/web/__tests__/helpers/pglite-migrations';
import {
  applyStagedPersist,
  requireStagedPersist,
} from '../../apps/web/__tests__/helpers/staged-persist-fixture';
import { personalAccount, signUp } from '../../apps/web/__tests__/helpers/v2-check-tables';
import {
  pageVantage,
  persistBuiltCheck,
  persistCalls,
  readOfFixes,
} from '../../apps/web/lib/v2/pipeline/persist';
import { fixEventFromRow, fixFromRow } from '../../apps/web/lib/v2/pipeline/rows';
import {
  BIG_SITE_PACKET_BYTES,
  GROWN_SHAPES,
  bigSiteInput,
  grownInput,
  payloadBytes,
} from '../../apps/web/lib/v2/pipeline/test-support/grown-built';
import {
  largeBuiltInput,
  largeBuiltSeed,
} from '../../apps/web/lib/v2/pipeline/test-support/large-built';
import { memoryEvidenceStore } from '../../apps/web/lib/v2/pipeline/test-support/memory-evidence';
import {
  pglitePersistDb,
  seedRunning,
  seedSite,
  singleCall,
  stageForSingleCall,
} from '../../apps/web/lib/v2/pipeline/test-support/pglite';
import {
  SECOND,
  secondCrawl,
  secondInput,
} from '../../apps/web/lib/v2/pipeline/test-support/second-check';
import { sqlPipelineStore } from '../../apps/web/lib/v2/pipeline/test-support/sql-store';
import {
  evidencePath,
  type EvidenceStore,
  type PersistDb,
  type PersistInput,
} from '../../apps/web/lib/v2/pipeline/types';
import type { CheckOwner } from '../../inngest/check-events';
import type { ReplayResult } from '../../inngest/check-replay';
import {
  TIMEOUT_MS,
  asDb,
  localDatabaseUrl,
  migrated,
  slowest,
  timed,
  underTimeout,
  type Sql,
} from './persist-test-db';

/**
 * Issue #492: a big site's result saved in pieces (begin_staged_persist, the flushes and
 * finish_staged_check), and the replay of a check whose save failed.
 *
 * THE DATABASE is a real Postgres on this machine when TRIAL_RACE_DB_URL names one (required when
 * TRIAL_RACE_REQUIRED=1), and PGlite otherwise. The rows, the refusals and the replay are the same
 * SQL on both. The 8 s test is not: PGlite has no statement timeout and its times say nothing about
 * Postgres's, so without a Postgres it is skipped, and the same four saves run on PGlite unbounded.
 *
 * THE SQL is the approved text in scripts/db/fixtures/e2-staged-persist.approved.sql, applied after
 * the repository's migrations until its own migration file lands; then the fixture goes. A database
 * without its functions fails this file in its first hook, naming them; it does not skip.
 *
 * A Postgres on CI or a laptop is faster than production's instance, so each request is held to a
 * tenth of the timeout, as persist-edges.test.ts holds its pieces.
 */

const URL_ENV = localDatabaseUrl();
const STATEMENT_BOUND_MS = TIMEOUT_MS / 10;
const ELEVEN_MB = 11 * 1024 * 1024;
const HOOK_TIMEOUT_MS = 600_000;
const TEST_TIMEOUT_MS = 300_000;

/** The PGlite test support's database: PGlite itself, or `asDb` over a Postgres. */
type Db = PGlite;

/** What the replay tests use of failed-save.ts. */
interface FailedSave {
  storeBuilt(evidence: EvidenceStore, check: CheckOwner, input: PersistInput): Promise<unknown>;
  failSave(db: Db, checkId: string): Promise<void>;
  endCheck(db: Db, checkId: string, status: 'finished' | 'partial'): Promise<void>;
  otherCheck(
    db: Db,
    siteId: string,
    checkId: string,
    status: 'running' | 'finished' | 'partial',
    minutes: number,
  ): Promise<void>;
  replayDeps(given: {
    store: ReturnType<typeof sqlPipelineStore>;
    evidence: EvidenceStore;
    persistDb: PersistDb;
    now: () => number;
  }): object;
  replay(
    deps: object,
    checkId: string,
  ): Promise<{ result: ReplayResult | null; error: unknown; ids: string[]; sent: unknown[] }>;
}
/**
 * Loaded by its path, which tsc does not follow: the pipeline's steps import `@sentry/nextjs`, and
 * with it Next's types, which make NODE_ENV a required key of every `env` in this package.
 */
const failedSave = fileURLToPath(
  new URL('../../apps/web/lib/v2/pipeline/test-support/failed-save.ts', import.meta.url),
);
const { storeBuilt, failSave, endCheck, otherCheck, replayDeps, replay } = (await import(
  failedSave
)) as FailedSave;

/** Every test's databases, copies of one with every migration and the approved SQL. */
const template = `persist_large_${process.pid}_${Date.now()}`;
let admin: Sql | null = null;
let pglite: PGlite | null = null;
let copies = 0;

beforeAll(async () => {
  if (URL_ENV) {
    admin = postgres(URL_ENV, { max: 1, onnotice: () => {} });
    // A copy needs its template without connections.
    await (await migrated(admin, URL_ENV, template)).end();
    return;
  }
  pglite = await freshDb();
  await applyAllMigrations(pglite);
  await applyStagedPersist(pglite);
  await requireStagedPersist(async (sql) => (await pglite!.query<{ proname: string }>(sql)).rows);
}, HOOK_TIMEOUT_MS);

afterAll(async () => {
  await admin?.unsafe(`drop database if exists ${template} with (force)`);
  await admin?.end();
  await pglite?.close();
}, HOOK_TIMEOUT_MS);

/** `body` over a database of its own; on Postgres, each statement has the 8 s timeout. */
async function withDb<T>(body: (db: Db) => Promise<T>): Promise<T> {
  if (!admin) {
    const db = (await pglite!.clone()) as PGlite;
    try {
      return await body(db);
    } finally {
      await db.close();
    }
  }
  const name = `${template}_${++copies}`;
  await admin.unsafe(`create database ${name} template ${template}`);
  const sql = underTimeout(URL_ENV!, name);
  try {
    return await body(asDb(sql) as Db);
  } finally {
    await sql.end();
    await admin.unsafe(`drop database if exists ${name} with (force)`);
  }
}

type Row = Record<string, unknown>;
const rowsOf = async (db: Db, text: string, params: unknown[] = []): Promise<Row[]> =>
  (await db.query<{ row: Row }>(text, params)).rows.map((r) => r.row);

const checkRow = async (db: Db, id: string): Promise<Row> =>
  (await rowsOf(db, `select to_jsonb(c) as row from public.checks c where id = $1`, [id]))[0]!;

/** How many pieces of any check are staged. */
const staged = async (db: Db): Promise<number> =>
  (
    await db.query<{ n: number }>(
      `select ((select count(*) from public.persist_chunks)
             + (select count(*) from public.persist_row_slices)
             + (select count(*) from public.persist_state))::int as n`,
    )
  ).rows[0]!.n;

// ─── The same rows either way ─────────────────────────────────────────────────────────────────────

/** The tables a save writes. `checks` is among them for its results. */
const TABLES = [
  'checks',
  'page_results',
  'link_edges',
  'access_tests',
  'site_fixes',
  'fix_events',
  'changes',
  'usage_events',
  'measurement_lineages',
] as const;
/** The columns the database's clock or sequence fills as it writes, so no two saves share them. */
const CLOCK = new Set(['created_at', 'updated_at', 'heartbeat_at', 'recorded_at', 'inserted_at']);

async function everyRow(db: Db): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  for (const table of TABLES) {
    const rows = await rowsOf(db, `select to_jsonb(t) as row from public.${table} t`);
    out[table] = rows
      .map((r) => JSON.stringify(Object.entries(r).filter(([k]) => !CLOCK.has(k))))
      .sort();
  }
  return out;
}

/** Saves `input` as the writer did before issue #492: the rows in pieces, the rest in one call. */
async function saveInOneCall(db: Db, input: PersistInput): Promise<unknown> {
  const port = pglitePersistDb(db);
  const calls = persistCalls(input);
  const target = await port.rowTarget(calls.checkId, calls.fetching, calls.identity);
  if (!target.running) throw new Error('the seeded check is running');
  for (const piece of calls.pieces) {
    const rows = piece.rows.map((r) => ({
      ...r,
      check_month: target.checkMonth,
      lineage_id: target.lineageId,
    }));
    await (piece.table === 'page_results' ? port.insertPageResults(rows) : port.insertEdges(rows));
  }
  await stageForSingleCall(db, calls);
  return singleCall(db, calls.payload);
}

const vantageOf = (batches: readonly unknown[]) =>
  pageVantage(
    (batches as { kind: string; pages: never[] }[]).flatMap((b) =>
      b.kind === 'crawl' ? b.pages : [],
    ),
  );

/**
 * The recorded site kept by an account, its first check saved, and its second running: built after a
 * member marked its orphan fix done, which it verifies, and before one marked another, whose rows the
 * save must withhold.
 */
async function secondCheck(db: Db, ids: { userEmail: string }) {
  const recorded = recordedBuild();
  const { accountId, seatId } = await personalAccount(db, await signUp(db, ids.userEmail));
  const site = { ...recorded.site, account_id: accountId };
  const first = buildCheck({ ...recorded, site });
  await seedSite(db, site);
  await seedRunning(db, recorded.check);
  await saveInOneCall(db, {
    built: first,
    vantage: vantageOf(recorded.batches),
    map_path: null,
    read: [],
  });
  const at = (ms: number) => new Date(Date.now() + ms).toISOString();
  const times = {
    queued_at: at(60_000),
    started_at: at(62_000),
    finished_at: at(600_000),
    expires_at: at(30 * 86_400_000),
  };
  const mark = (fixId: string) =>
    db.query(`select public.mark_fix_done($1, $2) as r`, [fixId, seatId]);
  const orphan = first.fixes.find((f) => f.type === 'orphan_pages')!;
  const other = first.fixes.find((f) => f.status === 'open' && f.id !== orphan.id)!;
  await mark(orphan.id);
  const fixes = (
    await rowsOf(db, `select to_jsonb(f) as row from public.site_fixes f order by f.id`)
  ).map(fixFromRow);
  const events = (
    await rowsOf(db, `select to_jsonb(e) as row from public.fix_events e order by e.id`)
  ).map(fixEventFromRow);
  await mark(other.id);
  const input = secondInput(first, times, { fixes, events });
  const built = buildCheck({ ...input, site });
  await seedRunning(db, input.check);
  return {
    orphan: orphan.id,
    other: other.id,
    input: {
      built,
      vantage: vantageOf(secondCrawl()),
      map_path: `${accountId}/${site.id}/${SECOND}/map.json.gz`,
      read: readOfFixes(fixes, events),
    } satisfies PersistInput,
  };
}

describe('the staged save on the database (issue #492)', () => {
  it(
    'piece writes equal the current single call',
    async () => {
      // One database, seeded once: the second check is saved by the one call, everything is read,
      // the save is taken back, and it is saved again in pieces.
      await withDb(async (db) => {
        const { orphan, other, input } = await secondCheck(db, {
          userEmail: `large-${randomUUID()}@example.com`,
        });
        await db.query('begin');
        const single = (await saveInOneCall(db, input)) as Row;
        const inOneCall = await everyRow(db);
        await db.query('rollback');

        const pieces = await persistBuiltCheck(
          pglitePersistDb(db),
          input,
          async () => undefined,
          undefined,
        );
        const inPieces = await everyRow(db);

        expect(single.written).toBe(true);
        expect(pieces.written).toBe(true);
        // The one call moved no page row or edge, which persistBuiltCheck answers as it stored them.
        expect(pieces.counts).toEqual({
          ...(single.counts as Row),
          page_results: input.built.page_results.length,
          link_edges: input.built.link_edges.length,
        });
        expect(pieces.verified).toEqual(single.verified);
        for (const table of TABLES) expect(inPieces[table], table).toEqual(inOneCall[table]);

        // Anti-vacuity: the save verified the one fix, withheld the other, and wrote in each table.
        expect(pieces.verified.map((v) => v.fix_id)).toContain(orphan);
        expect(pieces.counts.fixes_withheld).toBe(1);
        const row = (
          await rowsOf(db, `select to_jsonb(f) as row from public.site_fixes f where id = $1`, [
            other,
          ])
        )[0]!;
        expect(row.status).toBe('marked_done');
        for (const table of TABLES) expect(inPieces[table]!.length, table).toBeGreaterThan(0);
        expect(await staged(db)).toBe(0);
      });
    },
    TEST_TIMEOUT_MS,
  );

  /** An 11 MB result with its bulk in `shape`, or the site of issue #568: 3,111 fixes, 23 MB of packets. */
  type Large = (typeof GROWN_SHAPES)[number] | 'big_site';

  /** Saves a large result and answers each request's time; checks it is stored whole. */
  async function saveLarge(shape: Large) {
    return withDb(async (db) => {
      const { site, check } = largeBuiltSeed();
      await seedSite(db, site);
      await seedRunning(db, check);
      const small = largeBuiltInput(500, 5_000);
      const [input, least] =
        shape === 'big_site'
          ? [bigSiteInput(small), BIG_SITE_PACKET_BYTES]
          : [grownInput(small, shape, ELEVEN_MB), ELEVEN_MB];
      const bytes = payloadBytes(input);
      expect(bytes, 'the final payload').toBeGreaterThanOrEqual(least);
      const { port, calls } = timed(pglitePersistDb(db));
      const outcome = await persistBuiltCheck(port, input);
      expect(outcome.written).toBe(true);
      const { built } = input;
      expect(outcome.counts).toMatchObject({
        page_results: 500,
        link_edges: 5_000,
        fixes: built.fixes.length,
        fixes_withheld: 0,
      });
      const row = await checkRow(db, check.id);
      expect(row.status).toBe(built.check.status);
      expect(row.diff_inputs).toEqual(built.diff_inputs);
      expect(row.crawlers).toEqual(built.check.crawlers);
      const packets = await rowsOf(
        db,
        `select jsonb_build_object('id', id, 'packet', packet) as row from public.site_fixes`,
      );
      expect(new Map(packets.map((p) => [p.id, p.packet]))).toEqual(
        new Map(built.fixes.map((f) => [f.id, f.packet])),
      );
      expect(await staged(db)).toBe(0);
      process.stdout.write(
        `#492 ${shape} on ${admin ? 'Postgres' : 'PGlite'}: ${(bytes / 1024 / 1024).toFixed(1)} MiB in ` +
          `${calls.length} requests; the slowest stage ${slowest(calls, 'stageCheckRows', 'stageCheckText', 'stageCheckRowSlice')} ms, ` +
          `begin ${slowest(calls, 'beginStagedPersist')} ms, the slowest flush ` +
          `${slowest(calls, 'flushCheckChunk', 'flushCheckRowSlice', 'flushCheckColumn')} ms, ` +
          `finish ${slowest(calls, 'finishStagedCheck')} ms\n`,
      );
      return calls;
    });
  }

  it.skipIf(!URL_ENV).each(GROWN_SHAPES)(
    'an 11 MB result saves under the 8 s statement timeout (the bulk in %s)',
    async (shape) => {
      for (const c of await saveLarge(shape)) expect(c.ms, c.kind).toBeLessThan(STATEMENT_BOUND_MS);
    },
    TEST_TIMEOUT_MS,
  );

  it.skipIf(!!URL_ENV).each(GROWN_SHAPES)(
    'on PGlite, where no time is held to: an 11 MB result is stored whole (the bulk in %s)',
    async (shape) => {
      await saveLarge(shape);
    },
    TEST_TIMEOUT_MS,
  );

  // Issue #568. The finishing call reads every staged fix back in one statement, which that issue
  // leaves as it is: it has the 8 s timeout here, and is not held to the tenth.
  it.skipIf(!URL_ENV)(
    'a site of 3,111 fixes and 23 MB of packets saves under the 8 s statement timeout',
    async () => {
      for (const c of await saveLarge('big_site')) {
        const bound = c.kind === 'finishStagedCheck' ? TIMEOUT_MS : STATEMENT_BOUND_MS;
        expect(c.ms, c.kind).toBeLessThan(bound);
      }
    },
    TEST_TIMEOUT_MS,
  );

  it.skipIf(!!URL_ENV)(
    'on PGlite, where no time is held to: a site of 3,111 fixes and 23 MB of packets is stored whole',
    async () => {
      await saveLarge('big_site');
    },
    TEST_TIMEOUT_MS,
  );
});

// ─── The replay ───────────────────────────────────────────────────────────────────────────────────

/** A check of a site no account keeps, failed persist_failed, its built file stored, and its deps. */
async function failedCheck(db: Db) {
  const { site, check } = largeBuiltSeed();
  expect(site.account_id, 'anti-vacuity: no account keeps the site').toBeNull();
  await seedSite(db, site);
  await seedRunning(db, check);
  const input = largeBuiltInput(40, 200);
  const owner = { checkId: check.id, siteId: site.id, accountId: null };
  const evidence = memoryEvidenceStore();
  await storeBuilt(evidence, owner, input);
  await failSave(db, check.id);
  const deps = replayDeps({
    store: sqlPipelineStore(db),
    evidence,
    persistDb: pglitePersistDb(db),
    now: () => Date.now(),
  });
  return { owner, check, input, evidence, deps };
}

describe('the replay on the database (issue #492)', () => {
  /** The replay is refused with `reason`, and the check, its file and the staging are as they were. */
  async function refused(db: Db, f: Awaited<ReturnType<typeof failedCheck>>, reason: string) {
    const before = await checkRow(db, f.owner.checkId);
    const out = await replay(f.deps, f.owner.checkId);
    expect(out.error).toBeNull();
    expect(out.result).toEqual({ status: 'refused', reason });
    expect(out.ids).toEqual(['open']);
    expect(out.sent).toEqual([]);
    expect(await checkRow(db, f.owner.checkId)).toEqual(before);
    expect(f.evidence.objects.has(evidencePath(f.owner, 'built'))).toBe(true);
    expect(await staged(db)).toBe(0);
  }

  it(
    'replay refuses the wrong status and a newer result',
    async () => {
      // Each status a check can be in, other than failed with persist_failed.
      const set = (columns: string) => (db: Db, id: string) =>
        db.query(`update public.checks set ${columns} where id = $1`, [id]);
      for (const make of [
        set(`failure_reason = 'stalled'`),
        set(`status = 'queued', failure_reason = null, started_at = null, finished_at = null`),
        set(
          `status = 'running', failure_reason = null, finished_at = null, progress = '{"steps":[]}'`,
        ),
        (db: Db, id: string) => endCheck(db, id, 'finished'),
        (db: Db, id: string) => endCheck(db, id, 'partial'),
      ]) {
        await withDb(async (db) => {
          const f = await failedCheck(db);
          await make(db, f.owner.checkId);
          await refused(db, f, 'not_persist_failed');
          // The database refuses it too, should the check change after the step has read it.
          const answered = (await pglitePersistDb(db).beginStagedPersist({
            check_id: f.owner.checkId,
            replay: true,
            pieces: {},
          })) as Row;
          expect(answered).toMatchObject({ ready: false, written: false });
        });
      }
      for (const status of ['finished', 'partial'] as const) {
        await withDb(async (db) => {
          const f = await failedCheck(db);
          await otherCheck(db, f.owner.siteId, f.owner.checkId, status, 5);
          await refused(db, f, 'newer_result');
        });
      }
      await withDb(async (db) => {
        const f = await failedCheck(db);
        await otherCheck(db, f.owner.siteId, f.owner.checkId, 'running', 5);
        await refused(db, f, 'site_busy');
      });
      // A result older than the failed check does not stand in its way.
      await withDb(async (db) => {
        const f = await failedCheck(db);
        await otherCheck(db, f.owner.siteId, f.owner.checkId, 'finished', -5);
        expect((await replay(f.deps, f.owner.checkId)).result).toEqual({
          status: f.input.built.check.status,
        });
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'replay saves a failed anonymous check',
    async () => {
      await withDb(async (db) => {
        const { owner, input, evidence, deps } = await failedCheck(db);
        expect(evidencePath(owner, 'built')).toMatch(/^anon\//);
        const { status } = input.built.check;
        const out = await replay(deps, owner.checkId);
        expect(out.error).toBeNull();
        expect(out.result).toEqual({ status });
        expect(out.sent).toEqual([
          {
            id: `check-finished:${owner.checkId}`,
            name: 'check.finished',
            data: { ...owner, status },
          },
        ]);
        const row = await checkRow(db, owner.checkId);
        expect(row).toMatchObject({ status, failure_reason: null, persist_replay: false });
        const [counts] = await rowsOf(
          db,
          `select jsonb_build_object(
             'pages', (select count(*) from public.page_results where check_id = $1),
             'edges', (select count(*) from public.link_edges where check_id = $1),
             'fixes', (select count(*) from public.site_fixes where site_id = $2),
             'usage', (select count(*) from public.usage_events where check_id = $1)) as row`,
          [owner.checkId, owner.siteId],
        );
        expect(counts).toEqual({
          pages: input.built.page_results.length,
          edges: input.built.link_edges.length,
          fixes: input.built.fixes.length,
          usage: 0, // no account to count it for
        });
        expect(evidence.objects.has(evidencePath(owner, 'built'))).toBe(false);
        expect(await staged(db)).toBe(0);
      });
    },
    TEST_TIMEOUT_MS,
  );
});
