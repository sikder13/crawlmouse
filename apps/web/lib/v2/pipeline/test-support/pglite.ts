/**
 * The pipeline's database seams over PGlite, for tests. Persistence calls the same functions
 * production calls, and the reader selects `to_jsonb(t)`, which serialises a row as PostgREST does, so the
 * converters in rows.ts read the shapes they read in production.
 */
import type { PGlite, Transaction } from '@electric-sql/pglite';
import type { BuildInput } from '@crawlmouse/engine/v2/pipeline';
import type { Site } from '@crawlmouse/types/v2';
import { applyStagedPersist } from '../../../../__tests__/helpers/staged-persist-fixture';
import { PERSIST_RPC } from '../columns';
import {
  BEGIN_RPC,
  CLEAR_STAGED_RPC,
  FINISH_RPC,
  FLUSH_CHUNK_RPC,
  FLUSH_COLUMN_RPC,
  FLUSH_SLICE_RPC,
  LEASE_ROW,
  STAGE_RPC,
  STAGE_SLICE_RPC,
  STAGE_TEXT_RPC,
  type PersistCalls,
} from '../persist';
import type { CheckReader, PersistDb, ReplayState } from '../types';

type Db = PGlite | Transaction;

/** One call of the function `rpc`, its arguments in order; a `::jsonb` parameter is given as JSON. */
async function callRpc(db: Db, rpc: string, params: string, args: unknown[]): Promise<unknown> {
  const { rows } = await db.query<{ answer: unknown }>(
    `select public.${rpc}(${params}) as answer`,
    args,
  );
  return rows[0]!.answer;
}

/**
 * persist_built_check, the one call that wrote a check before issue #492, over `payload`. No code of
 * the application calls it: the tests of the function and of the same rows either way do.
 */
export const singleCall = (db: Db, payload: unknown): Promise<unknown> =>
  callRpc(db, PERSIST_RPC, '$1::jsonb', [JSON.stringify(payload)]);

/** Stages the access tests of `calls` for `singleCall`, as the writer did before issue #492. */
export async function stageForSingleCall(db: Db, calls: PersistCalls): Promise<void> {
  for (const s of calls.stages)
    await pglitePersistDb(db).stageCheckRows(calls.checkId, s.collection, s.chunk, s.rows);
}

/** The databases this port has seen to have the staged-persist functions, or is giving them to. */
const staged = new WeakMap<Db, Promise<void>>();

/**
 * TEMPORARY, with the fixture (issue #492): a PGlite database with the repository's migrations alone
 * lacks the staged-persist functions, so the port applies the approved SQL to it before its first
 * call. One that has them, applied by its test or, later, by the migration, is left as it is.
 */
function withStagedPersist(db: Db): Promise<void> {
  const seen = staged.get(db);
  if (seen) return seen;
  const applied = (async () => {
    const { rows } = await db.query<{ has: boolean }>(
      `select exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                       where n.nspname = 'public' and p.proname = $1) as has`,
      [FINISH_RPC],
    );
    if (!rows[0]!.has) await applyStagedPersist(db);
  })();
  staged.set(db, applied);
  return applied;
}

export function pglitePersistDb(db: Db): PersistDb {
  const callStaged = async (rpc: string, params: string, args: unknown[]) => {
    await withStagedPersist(db);
    return callRpc(db, rpc, params, args);
  };
  return {
    stageCheckRows: (checkId, collection, chunk, rows) =>
      callStaged(STAGE_RPC, '$1, $2, $3, $4::jsonb', [
        checkId,
        collection,
        chunk,
        JSON.stringify(rows),
      ]),
    stageCheckText: (checkId, collection, chunk, parts) =>
      callStaged(STAGE_TEXT_RPC, '$1, $2, $3, $4::jsonb', [
        checkId,
        collection,
        chunk,
        JSON.stringify(parts),
      ]),
    stageCheckRowSlice: (checkId, collection, rowIndex, chunk, parts) =>
      callStaged(STAGE_SLICE_RPC, '$1, $2, $3, $4, $5::jsonb', [
        checkId,
        collection,
        rowIndex,
        chunk,
        JSON.stringify(parts),
      ]),
    clearStagedCheck: (checkId) => callStaged(CLEAR_STAGED_RPC, '$1', [checkId]),
    beginStagedPersist: (payload) => callStaged(BEGIN_RPC, '$1::jsonb', [JSON.stringify(payload)]),
    flushCheckChunk: (checkId, collection, chunk) =>
      callStaged(FLUSH_CHUNK_RPC, '$1, $2, $3', [checkId, collection, chunk]),
    flushCheckRowSlice: (checkId, collection, rowIndex) =>
      callStaged(FLUSH_SLICE_RPC, '$1, $2, $3', [checkId, collection, rowIndex]),
    flushCheckColumn: (checkId, column) =>
      callStaged(FLUSH_COLUMN_RPC, '$1, $2', [checkId, column]),
    finishStagedCheck: (payload) => callStaged(FINISH_RPC, '$1::jsonb', [JSON.stringify(payload)]),
    // The save lease (issue #574), by the statements persist.ts makes through PostgREST.
    async takeSaveLease(now, until) {
      const key = [LEASE_ROW.bucket_key, LEASE_ROW.window_start];
      const { rows } = await db.query(
        `update public.rate_limits set request_count = $3
          where bucket_key = $1 and window_start = $2 and request_count < $4 returning 1`,
        [...key, until, now],
      );
      if (rows.length === 1) return true;
      const { rows: made } = await db.query(
        `insert into public.rate_limits (bucket_key, window_start, request_count)
         values ($1, $2, $3) on conflict (bucket_key, window_start) do nothing returning 1`,
        [...key, until],
      );
      return made.length === 1;
    },
    async moveSaveLease(from, until) {
      const { rows } = await db.query(
        `update public.rate_limits set request_count = $3
          where bucket_key = $1 and window_start = $2 and request_count = $4 returning 1`,
        [LEASE_ROW.bucket_key, LEASE_ROW.window_start, until, from],
      );
      return rows.length === 1;
    },
    async replayState(checkId) {
      await withStagedPersist(db);
      const { rows } = await db.query<ReplayState>(
        `select status, failure_reason, persist_replay from public.checks where id = $1`,
        [checkId],
      );
      return rows[0] ?? null;
    },
    // F-330, as the service role does it through PostgREST (persist.ts supabasePersistDb).
    async rowTarget(checkId, fetching, identity) {
      const { rows: found } = await db.query<{
        status: string;
        check_month: string;
        same: boolean;
      }>(
        `select status, check_month::text as check_month,
                (site_id = $2::uuid and trigger = $3 and grade_version = $4
                 and queued_at = $5::timestamptz
                 and started_at is not distinct from $6::timestamptz) as same
           from public.checks where id = $1`,
        [
          checkId,
          identity.site_id,
          identity.trigger,
          identity.grade_version,
          identity.queued_at,
          identity.started_at,
        ],
      );
      if (found.length === 0) throw new Error(`persistBuiltCheck: check ${checkId} not found`);
      // In persist_built_check's order: a check that is not running first, then the comparison.
      const { status, check_month: checkMonth } = found[0]!;
      if (status !== 'running') return { running: false, status };
      if (!found[0]!.same) {
        throw new Error(
          `persistBuiltCheck: the built check's site, trigger, grade version, queue time or start time differs from check ${checkId}`,
        );
      }
      await db.query(`select public.v2_premake_month_partitions($1::date, $1::date)`, [checkMonth]);
      const l = JSON.stringify(fetching);
      await db.query(
        `insert into public.measurement_lineages (id, engine_sha, detector_ruleset_version,
           crawler_registry_version, worker_release, population_version, created_at)
         select (l ->> 'id')::uuid, l ->> 'engine_sha', l ->> 'detector_ruleset_version',
                l ->> 'crawler_registry_version', l ->> 'worker_release', l ->> 'population_version',
                (l ->> 'created_at')::timestamptz
           from (select $1::jsonb as l) x
         on conflict (engine_sha, detector_ruleset_version, crawler_registry_version, worker_release,
                      population_version) do nothing`,
        [l],
      );
      const { rows: lineage } = await db.query<{ id: string }>(
        `select m.id from public.measurement_lineages m, (select $1::jsonb as l) x
          where m.engine_sha = l ->> 'engine_sha'
            and m.detector_ruleset_version = l ->> 'detector_ruleset_version'
            and m.crawler_registry_version = l ->> 'crawler_registry_version'
            and m.worker_release is not distinct from l ->> 'worker_release'
            and m.population_version is not distinct from l ->> 'population_version'`,
        [l],
      );
      if (lineage.length !== 1) throw new Error('rowTarget: not one lineage');
      return { running: true, lineageId: lineage[0]!.id, checkMonth };
    },
    async storedRows(checkId) {
      const { rows } = await db.query<{ status: string; page_results: number; link_edges: number }>(
        `select c.status,
                (select count(*)::int from public.page_results p where p.check_id = c.id) as page_results,
                (select count(*)::int from public.link_edges e where e.check_id = c.id) as link_edges
           from public.checks c where c.id = $1`,
        [checkId],
      );
      if (rows.length !== 1) throw new Error(`storedRows: check ${checkId} not found`);
      return rows[0]!;
    },
    // The columns persist_built_check inserts (migration 20261112000001, step 4), from the rows.
    async insertPageResults(rows) {
      await db.query(
        `insert into public.page_results (
           check_id, check_month, lineage_id, url, template_key, kind, status_code, depth, links_in,
           links_out, pagerank_share, is_orphan, js_only, found_via, sitemap_lastmod,
           suggested_parent_url, sampled, without_js, crawlers_reached, crawlers_reading_text,
           content_failures, final_url, redirect, canonical_declared, hreflang, content_simhash,
           is_html, links_read, robots_search, title, meta_description, identity_sent,
           source_ip_class, request_headers, headers)
         select r.check_id, r.check_month, r.lineage_id, r.url, r.template_key, r.kind,
                r.status_code, r.depth, r.links_in, r.links_out, r.pagerank_share, r.is_orphan,
                r.js_only, r.found_via, r.sitemap_lastmod, r.suggested_parent_url, r.sampled,
                r.without_js, r.crawlers_reached, r.crawlers_reading_text, r.content_failures,
                r.final_url, r.redirect, r.canonical_declared, r.hreflang, r.content_simhash,
                r.is_html, r.links_read, r.robots_search, r.title, r.meta_description,
                r.identity_sent, r.source_ip_class, r.request_headers, r.headers
           from jsonb_to_recordset($1::jsonb) as r (
             check_id uuid, check_month date, lineage_id uuid, url text, template_key text,
             kind text, status_code smallint, depth integer, links_in integer, links_out integer,
             pagerank_share double precision, is_orphan boolean, js_only boolean, found_via text,
             sitemap_lastmod date, suggested_parent_url text, sampled boolean, without_js jsonb,
             crawlers_reached integer, crawlers_reading_text integer, content_failures text[],
             final_url text, redirect jsonb, canonical_declared jsonb, hreflang jsonb,
             content_simhash text, is_html boolean, links_read boolean, robots_search jsonb,
             title jsonb, meta_description jsonb, identity_sent text, source_ip_class text,
             request_headers jsonb, headers jsonb)
         on conflict (check_id, url_hash, check_month) do nothing`,
        [JSON.stringify(rows)],
      );
    },
    async insertEdges(rows) {
      await db.query(
        `insert into public.link_edges (check_id, check_month, lineage_id, from_url, to_url,
           anchor_text, is_generic_anchor, js_only)
         select r.check_id, r.check_month, r.lineage_id, r.from_url, r.to_url, r.anchor_text,
                r.is_generic_anchor, r.js_only
           from jsonb_to_recordset($1::jsonb) as r (check_id uuid, check_month date,
             lineage_id uuid, from_url text, to_url text, anchor_text text,
             is_generic_anchor boolean, js_only boolean)
         on conflict (check_id, from_hash, to_hash, check_month) do nothing`,
        [JSON.stringify(rows)],
      );
    },
  };
}

/** A table or column name, as this reader interpolates it. */
const NAME = /^[a-z_]+$/;

export function pgliteCheckReader(db: Db): CheckReader {
  return {
    async rows(table, column, values, options = {}) {
      const where = Object.entries(options.where ?? {});
      const whereIn = Object.entries(options.whereIn ?? {});
      const { columns, notNull } = options;
      const names = [
        column,
        ...[...where, ...whereIn].map(([k]) => k),
        ...(columns ?? []),
        notNull ?? column,
      ];
      if (!NAME.test(table) || !names.every((c) => NAME.test(c)))
        throw new Error(`pgliteCheckReader: not a name: ${table}.${column}`);
      const extra =
        where.map(([k], i) => ` and t.${k}::text = $${i + 2}`).join('') +
        whereIn
          .map(([k], i) => ` and t.${k}::text = any($${i + 2 + where.length}::text[])`)
          .join('') +
        (notNull === undefined ? '' : ` and t.${notNull} is not null`);
      const limit =
        options.limit === undefined ? '' : ` limit ${Math.max(0, Math.floor(options.limit))}`;
      // With `columns`, a row holds those alone, as PostgREST's select answers.
      const row =
        columns === undefined
          ? 'to_jsonb(t)'
          : `(select to_jsonb(s) from (select ${columns.map((c) => `t."${c}"`).join(', ')}) s)`;
      const { rows } = await db.query<{ row: Record<string, unknown> }>(
        `select ${row} as row from public.${table} t where t.${column}::text = any($1::text[])${extra}${limit}`,
        [values, ...where.map(([, v]) => v), ...whereIn.map(([, v]) => v)],
      );
      return rows.map((r) => r.row);
    },
  };
}

type SeededCheck = Pick<
  BuildInput['check'],
  'id' | 'site_id' | 'trigger' | 'grade_version' | 'queued_at' | 'started_at' | 'expires_at'
>;

/** `site`, and `check` running as claim_check leaves a check: what persist_built_check writes over. */
export async function seedRunningCheck(db: Db, site: Site, check: SeededCheck): Promise<void> {
  await seedSite(db, site);
  await seedRunning(db, check);
}

/** `site`, its schedule flattened as the sites table stores it; a client report is not seeded. */
export async function seedSite(db: Db, site: Site): Promise<void> {
  await db.query(
    `insert into public.sites (id, account_id, host, staging_of_site_id, client_name,
                               client_contact_name, client_contact_email, schedule_cadence,
                               schedule_iso_weekday, schedule_hour_local, competitor_hosts,
                               slack_channel, owner_seat_id, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [
      site.id,
      site.account_id,
      site.host,
      site.staging_of_site_id,
      site.client_name,
      site.client_contact_name,
      site.client_contact_email,
      site.schedule?.cadence ?? null,
      site.schedule?.iso_weekday ?? null,
      site.schedule?.hour_local ?? null,
      site.competitor_hosts,
      site.slack_channel,
      site.owner_seat_id,
      site.created_at,
    ],
  );
}

/** `check` of a site already seeded, running as claim_check leaves a check. */
export async function seedRunning(db: Db, check: SeededCheck): Promise<void> {
  await db.query(
    `insert into public.checks (id, site_id, status, trigger, grade_version, queued_at, started_at,
                                expires_at, progress, inngest_run_id, heartbeat_at)
     values ($1, $2, 'running', $3, $4, $5, $6, $7, $8::jsonb, 'test-run', now())`,
    [
      check.id,
      check.site_id,
      check.trigger,
      check.grade_version,
      check.queued_at,
      check.started_at,
      check.expires_at,
      JSON.stringify({
        steps: [{ phase: 'grading', state: 'now' }],
        pages_crawled: 0,
        pages_estimated: null,
        links_found: 0,
        elapsed_ms: 0,
        recent_fetches: [],
      }),
    ],
  );
}
