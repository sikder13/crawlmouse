import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PIECES_PER_STEP,
  chunked,
  persistBuiltCheck,
  persistCalls,
  persistStep,
} from '../../apps/web/lib/v2/pipeline/persist';
import {
  largeBuiltInput,
  largeBuiltSeed,
} from '../../apps/web/lib/v2/pipeline/test-support/large-built';
import {
  pglitePersistDb,
  seedRunning,
  seedSite,
  singleCall,
} from '../../apps/web/lib/v2/pipeline/test-support/pglite';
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
 * F-330: a 2,000-page check persisted on production as it was (25 Nov, check 37944f5e) and as it is
 * now, on a real Postgres with PostgREST's 8 s `statement_timeout` on every call, and with
 * `link_edges` already holding ten times production's rows (production held 56,859 on 25 Nov).
 *
 * The edge count is what `large.lab` produced on staging, 37,540. Production's insert of those
 * edges in persist_built_check, one statement, passed 8 s three times and the check failed. Now
 * the page rows and the edges are written first, in pieces (persist.ts PIECE_ROWS), each its own
 * statement, and the rest is staged, flushed and finished (issue #492; a result of 11 MB is
 * persist-large-result.test.ts).
 *
 * Run like render-budget-race.test.ts: against TRIAL_RACE_DB_URL (a Postgres on this machine),
 * required when TRIAL_RACE_REQUIRED=1, skipped otherwise. A Postgres on CI or a laptop is faster
 * than production's instance (about 2.8× slower than staging's on this call; a2/status.md, inbox
 * 113), so the bound each piece is held to is a tenth of the timeout, not the timeout itself.
 */

const URL_ENV = localDatabaseUrl();

const PAGES = 2_000;
const EDGES = 37_540;
/**
 * The shapes persisted the new way: production's failing check, and the densest 500-page check QA
 * measured on staging (19,886 edges, 2.4× the most production has saved in one call), on which the
 * Free 500-page check is held.
 */
const SHAPES = [
  { name: 'now', pages: PAGES, edges: EDGES },
  { name: 'dense500', pages: 500, edges: 19_886 },
] as const;
/** Production's `link_edges` on 25 Nov, ten times over. */
const FILLER_EDGES = 568_590;
/**
 * What each call that saves the rest of the check is held to on CI, so that production stays under
 * 4 s (inbox 114's margin, inbox 120): the bound persist_built_check was held to when it wrote the
 * rest alone. On production's first 2,000-page save after #214 (fc947155, a2/evidence/prod-2000) that
 * call took 3,460 ms against 268 ms here on CI for the same shape: 12.9×. 4,000 ms ÷ 12.9 = 310 ms,
 * rounded down to 300. The ratio is one reading: the same ratio for an edge piece was 49× (2,257 ms
 * against 46 ms), so production's figure is still read after deploy.
 */
const FINISH_BOUND_MS = 300;
/** The port's methods that save the rest of the check, after the page rows and edges. */
const REST = [
  'clearStagedCheck',
  'stageCheckRows',
  'stageCheckText',
  'stageCheckRowSlice',
  'beginStagedPersist',
  'flushCheckChunk',
  'flushCheckRowSlice',
  'flushCheckColumn',
  'finishStagedCheck',
];
/** The port's methods that hold the save lease, around a big save's writes (issue #574). */
const LEASE = ['takeSaveLease', 'moveSaveLease'];
/** What one edge piece is held to: a tenth of the timeout, for production's slower instance. */
const PIECE_BOUND_MS = TIMEOUT_MS / 10;
const HOOK_TIMEOUT_MS = 600_000;
const TEST_TIMEOUT_MS = 300_000;

/**
 * How many times the median edge piece the one statement takes, at least. Both are timed in the same
 * test, so a fast runner moves both. The median, because one slow piece moves the slowest: the first
 * CI run that timed them here (46741330378) read 1,397 ms against a slowest piece of 139 ms, 10×,
 * where nine runs against the slowest piece of the `now` case had read 16× to 26×.
 */
const ONE_STATEMENT_PIECES = 5;

/** The site, and ten times production's edges under another check of the same month. */
async function seedWithFiller(sql: Sql) {
  const { site, check } = largeBuiltSeed();
  await seedSite(asDb(sql), site);
  // On a site of its own: a site has one running check at a time (checks_one_running_per_site).
  const fillerSite = { ...site, id: randomUUID(), host: 'filler.test' };
  await seedSite(asDb(sql), fillerSite);
  const filler = { ...check, id: randomUUID(), site_id: fillerSite.id };
  await seedRunning(asDb(sql), filler);
  const [lineage] = await sql`
    insert into public.measurement_lineages (id, engine_sha, detector_ruleset_version,
      crawler_registry_version, worker_release, population_version, created_at)
    values (${randomUUID()}, ${'f'.repeat(40)}, '9.9.9', ${'e'.repeat(64)}, 'filler', null, now())
    returning id`;
  // The filler goes straight into link_edges; the migrations create only the months around the day
  // they run, and the fixture's month can be outside them.
  await sql`
    select public.v2_premake_month_partitions(check_month, check_month)
      from public.checks where id = ${filler.id}`;
  await sql`
    insert into public.link_edges (check_id, check_month, lineage_id, from_url, to_url,
      anchor_text, is_generic_anchor, js_only)
    select ${filler.id}, c.check_month, ${lineage!.id}, 'https://filler.test/p/' || (g / 20),
           'https://filler.test/q/' || g, 'filler ' || g, false, false
      from generate_series(1, ${FILLER_EDGES}) g, public.checks c where c.id = ${filler.id}`;
  await sql`analyze public.link_edges`;
  return { site, check };
}

describe.skipIf(!URL_ENV)('a 2,000-page check persisted under an 8 s timeout (F-330)', () => {
  const stamp = `${process.pid}_${Date.now()}`;
  const names = {
    now: `persist_edges_${stamp}`,
    dense500: `persist_edges_dense_${stamp}`,
    before: `persist_edges_before_${stamp}`,
    steps: `persist_edges_steps_${stamp}`,
  };
  let admin: Sql;
  const dbs: Partial<Record<keyof typeof names, Sql>> = {};

  beforeAll(async () => {
    admin = postgres(URL_ENV!, { max: 1, onnotice: () => {} });
    for (const key of Object.keys(names) as (keyof typeof names)[]) {
      dbs[key] = await migrated(admin, URL_ENV!, names[key]);
      await seedWithFiller(dbs[key]!);
    }
  }, HOOK_TIMEOUT_MS);

  afterAll(async () => {
    for (const sql of Object.values(dbs)) await sql?.end();
    for (const name of Object.values(names)) {
      await admin?.unsafe(`drop database if exists ${name} with (force)`);
    }
    await admin?.end();
  }, HOOK_TIMEOUT_MS);

  it.each(SHAPES)(
    '$name ($pages pages, $edges edges): every call well inside 8 s, every edge once, the check finished last',
    async ({ name, pages: PAGES, edges: EDGES }) => {
      const { check } = largeBuiltSeed();
      await seedRunning(asDb(dbs[name]!), check);
      const sql = underTimeout(URL_ENV!, names[name]);
      try {
        const input = largeBuiltInput(PAGES, EDGES);
        expect(input.built.link_edges).toHaveLength(EDGES);
        const { port, calls } = timed(pglitePersistDb(asDb(sql)));
        const outcome = await persistBuiltCheck(port, input);
        expect(outcome.written).toBe(true);
        expect(outcome.counts).toMatchObject({ page_results: PAGES, link_edges: EDGES });
        const [{ n }] = (await sql`
          select count(*)::int as n from public.link_edges where check_id = ${check.id}`) as unknown as [
          { n: number },
        ];
        expect(n).toBe(EDGES);
        const kinds = calls.map((c) => c.kind).filter((k) => !LEASE.includes(k));
        expect(kinds.at(-1)).toBe('finishStagedCheck');
        expect(kinds.lastIndexOf('insertEdges')).toBeLessThan(kinds.indexOf('clearStagedCheck'));
        expect(kinds.lastIndexOf('insertPageResults')).toBeLessThan(kinds.indexOf('insertEdges'));
        const pieces = calls.filter((c) => c.kind === 'insertEdges');
        const pagePieces = calls.filter((c) => c.kind === 'insertPageResults');
        expect(pagePieces.length, 'the page rows are written in pieces').toBeGreaterThan(0);
        for (const c of calls) expect(c.ms, c.kind).toBeLessThan(TIMEOUT_MS);
        for (const c of [...pieces, ...pagePieces])
          expect(c.ms, `a ${c.kind} piece`).toBeLessThan(PIECE_BOUND_MS);
        const rest = calls.filter((c) => REST.includes(c.kind));
        process.stdout.write(
          `F-330 ${name} (${PAGES} pages, ${EDGES} edges): ${pagePieces.length} page pieces, the ` +
            `slowest ${slowest(pagePieces)} ms; ${pieces.length} edge pieces, the slowest ` +
            `${slowest(pieces)} ms; the rest in ${rest.length} calls, the slowest ${slowest(rest)} ms, ` +
            `finish_staged_check ${slowest(calls, 'finishStagedCheck')} ms\n`,
        );
        // The rest of the check, each call a statement: within FINISH_BOUND_MS (inbox 114, 120).
        for (const c of rest) expect(c.ms, c.kind).toBeLessThan(FINISH_BOUND_MS);
        // A retried persist step writes no edge twice.
        await persistBuiltCheck(pglitePersistDb(asDb(sql)), input);
        const [{ again }] = (await sql`
          select count(*)::int as again from public.link_edges where check_id = ${check.id}`) as unknown as [
          { again: number },
        ];
        expect(again).toBe(EDGES);
        const [{ pages }] = (await sql`
          select count(*)::int as pages from public.page_results where check_id = ${check.id}`) as unknown as [
          { pages: number },
        ];
        expect(pages).toBe(PAGES);
      } finally {
        await sql.end();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'across steps: 10 pieces a step, the check running between them and finished by the last',
    async () => {
      const PER_STEP = 10;
      const { check } = largeBuiltSeed();
      await seedRunning(asDb(dbs.steps!), check);
      const sql = underTimeout(URL_ENV!, names.steps);
      try {
        const input = largeBuiltInput(PAGES, EDGES);
        const n = persistCalls(input).pieces.length;
        expect(n, 'anti-vacuity: several steps').toBeGreaterThan(2 * PER_STEP);
        const status = async () =>
          (
            (await sql`select status from public.checks where id = ${check.id}`) as unknown as [
              { status: string },
            ]
          )[0].status;
        const stepMs: number[] = [];
        let from: number | null = 0;
        let lease: number | undefined;
        while (from !== null) {
          const { port, calls } = timed(pglitePersistDb(asDb(sql)));
          const t = performance.now();
          const step = await persistStep(port, input, { from, perStep: PER_STEP, lease });
          stepMs.push(performance.now() - t);
          for (const c of calls) expect(c.ms, c.kind).toBeLessThan(TIMEOUT_MS);
          if (step.next === null) {
            expect(calls.filter((c) => !LEASE.includes(c.kind)).at(-1)!.kind).toBe(
              'finishStagedCheck',
            );
            from = null;
          } else {
            expect(step.waiting, 'the save holds its lease from step to step').toBeUndefined();
            lease = step.lease;
            expect(calls.filter((c) => REST.includes(c.kind))).toEqual([]);
            expect(await status()).toBe('running');
            from = step.next;
          }
        }
        expect(stepMs).toHaveLength(Math.ceil(n / PER_STEP));
        expect(await status()).not.toBe('running');
        const [{ e, pr }] = (await sql`
          select (select count(*)::int from public.link_edges where check_id = ${check.id}) as e,
                 (select count(*)::int from public.page_results where check_id = ${check.id}) as pr
        `) as unknown as [{ e: number; pr: number }];
        expect([e, pr]).toEqual([EDGES, PAGES]);
        process.stdout.write(
          `F-330 steps: ${n} pieces in ${stepMs.length} steps of ${PER_STEP}, the slowest step ` +
            `${Math.round(Math.max(...stepMs))} ms (PIECES_PER_STEP is ${PIECES_PER_STEP})\n`,
        );
      } finally {
        await sql.end();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'before: the edges inside persist_built_check, one statement, take several pieces’ time',
    async () => {
      const { check } = largeBuiltSeed();
      await seedRunning(asDb(dbs.before!), check);
      const sql = underTimeout(URL_ENV!, names.before);
      try {
        const input = largeBuiltInput(PAGES, EDGES);
        const calls = persistCalls(input);
        const pdb = pglitePersistDb(asDb(sql));
        // The same check's pieces first, for the comparison, and rolled back: all but the last, so
        // the step neither finishes the check nor leaves a row.
        const { port, calls: timings } = timed(pdb);
        await sql.unsafe('begin');
        try {
          const step = await persistStep(port, input, {
            from: 0,
            perStep: calls.pieces.length - 1,
          });
          expect(step.next, 'the check is not finished').not.toBeNull();
        } finally {
          await sql.unsafe('rollback');
        }
        const pieces = timings.filter((c) => c.kind === 'insertEdges');
        expect(pieces.length, 'anti-vacuity: edge pieces were timed').toBeGreaterThan(
          ONE_STATEMENT_PIECES,
        );
        const sorted = pieces.map((c) => c.ms).sort((a, b) => a - b);
        const median = sorted[Math.floor(sorted.length / 2)]!;
        // As persist.ts did before F-330: the page rows and edges staged, and moved by
        // persist_built_check.
        for (const st of calls.stages) {
          await pdb.stageCheckRows(calls.checkId, st.collection, st.chunk, st.rows);
        }
        const pageChunks = chunked(
          calls.pieces.filter((pc) => pc.table === 'page_results').flatMap((pc) => pc.rows),
        );
        for (const [i, rows] of pageChunks.entries()) {
          await pdb.stageCheckRows(calls.checkId, 'page_results', i, rows);
        }
        const edgeChunks = chunked(calls.edges.flat());
        for (const [i, rows] of edgeChunks.entries()) {
          await pdb.stageCheckRows(calls.checkId, 'link_edges', i, rows);
        }
        const payload = {
          ...calls.payload,
          staged: {
            ...(calls.payload.staged as object),
            page_results: { chunks: pageChunks.length, rows: PAGES },
            link_edges: { chunks: edgeChunks.length, rows: EDGES },
          },
        };
        const t = performance.now();
        const answer = (await singleCall(asDb(sql), payload)) as { written: boolean };
        const ms = Math.round(performance.now() - t);
        expect(answer.written).toBe(true);
        process.stdout.write(
          `F-330 before: persist_built_check with every page row and edge in it ${ms} ms, ` +
            `${(ms / median).toFixed(1)} times the median edge piece (${Math.round(median)} ms, ` +
            `the slowest ${Math.round(sorted.at(-1)!)} ms)\n`,
        );
        // The one statement production cancelled at 8 s takes many pieces' time.
        expect(ms / median, 'the one statement, in median edge pieces').toBeGreaterThan(
          ONE_STATEMENT_PIECES,
        );
      } finally {
        await sql.end();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
