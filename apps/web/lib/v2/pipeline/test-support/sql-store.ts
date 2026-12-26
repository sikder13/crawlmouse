/**
 * The PipelineStore over SQL, for PGlite: the same statements as supabasePipelineStore, written out,
 * so the pipeline's integration tests and the live run (D14) run against the migrations without a
 * PostgREST. Rows are read as `to_jsonb(...)`, which gives PostgREST's JSON shapes (timestamps as
 * strings), and go through the same converters.
 */
import type { CheckSide } from '@crawlmouse/engine/v2/pipeline';
import { readOpenChecks } from '../big-line';
import { clockFromAccountRow } from '../load-for';
import type { ReapedCheck } from '../../../../../../inngest/check-reaper';
import { checkFromRow, fixEventFromRow, fixFromRow, siteFromRow } from '../rows';
import {
  BASELINE_LOOKBACK,
  baselinesOf,
  batchDone,
  graded,
  knownReason,
  packetOf,
  statesOf,
  type ClaimOutcome,
  type PipelineStore,
  type RequestSite,
} from '../store';
import type { CrawlBatchRow } from '../types';
import { pgliteCheckReader } from './pglite';

/** What the store needs of a connection: PGlite, or a transaction of one, satisfies it. */
export interface SqlDb {
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

type Row = Record<string, unknown>;

export function sqlPipelineStore(db: SqlDb): PipelineStore {
  const rows = async (sql: string, params: unknown[]): Promise<Row[]> =>
    (await db.query<{ row: Row }>(sql, params)).rows.map((r) => r.row);
  const one = async (sql: string, params: unknown[]): Promise<Row | null> =>
    (await rows(sql, params))[0] ?? null;
  /** For each partial row with no stored jobs, its sampled pages with no crawler test (rows.ts jobsOfRow). */
  const untested = async (checks: readonly Row[]): Promise<Map<string, number>> => {
    const ids = checks
      .filter((r) => r.status === 'partial' && !(r.diff_inputs as { jobs?: unknown } | null)?.jobs)
      .map((r) => String(r.id));
    const out = new Map(ids.map((id) => [id, 0]));
    if (ids.length === 0) return out;
    const { rows: counted } = await db.query<{ check_id: string; n: number }>(
      `select check_id::text, count(*)::int as n from public.page_results
        where check_id = any($1::uuid[]) and sampled and crawlers_reached is null group by check_id`,
      [ids],
    );
    for (const r of counted) out.set(r.check_id, r.n);
    return out;
  };

  return {
    async claim(checkId, runId, progress) {
      const { rows: r } = await db.query<{ outcome: ClaimOutcome }>(
        `select public.claim_check($1::uuid, $2, $3::jsonb) as outcome`,
        [checkId, runId, JSON.stringify(progress)],
      );
      return r[0]!.outcome;
    },

    // The reader asks its database for `query` alone, which is what an SqlDb is.
    openChecks: () => readOpenChecks(pgliteCheckReader(db as never)),

    async stayQueued(checkId, at) {
      await db.query(
        `update public.checks set heartbeat_at = $2::timestamptz
          where id = $1::uuid and status = 'queued' and inngest_run_id is null`,
        [checkId, at],
      );
    },

    async fail(checkId, reason, runId) {
      knownReason(reason);
      const { rows: r } = await db.query<{ moved: boolean }>(
        `select public.fail_check($1::uuid, $2, $3) as moved`,
        [checkId, reason, runId],
      );
      return r[0]!.moved === true;
    },

    async takeFullRender(accountId, checkId, limit) {
      const { rows: r } = await db.query<{ ok: boolean }>(
        `select public.take_full_render($1::uuid, $2::uuid, $3) as ok`,
        [accountId, checkId, limit],
      );
      return r[0]!.ok === true;
    },

    async giveBackFullRender(checkId) {
      const { rows: held } = await db.query<{ account_id: string }>(
        `select account_id from public.full_render_uses where check_id = $1::uuid`,
        [checkId],
      );
      for (const { account_id } of held) {
        await db.query(`select public.give_back_full_render($1::uuid, $2::uuid)`, [
          account_id,
          checkId,
        ]);
      }
    },

    async requeue(checkId, runId, at) {
      const { rows: moved } = await db.query(
        `update public.checks
            set status = 'queued', started_at = null, progress = null, inngest_run_id = null,
                heartbeat_at = $3::timestamptz
          where id = $1::uuid and status = 'running' and inngest_run_id = $2
          returning id`,
        [checkId, runId, at],
      );
      if (moved.length === 0) {
        const { rows: now } = await db.query<{ status: string; inngest_run_id: string | null }>(
          `select status, inngest_run_id from public.checks where id = $1::uuid`,
          [checkId],
        );
        if (now[0]?.status !== 'queued' || now[0].inngest_run_id !== null) return false;
      }
      return true;
    },

    async deleteBatches(checkId) {
      await db.query(`delete from public.crawl_batches where check_id = $1::uuid`, [checkId]);
    },

    async defer(checkId, runId, until, at) {
      const { rows: moved } = await db.query(
        `update public.checks
            set status = 'deferred', deferred_until = $3::timestamptz, inngest_run_id = null,
                heartbeat_at = $4::timestamptz
          where id = $1::uuid and status = 'running' and inngest_run_id = $2
          returning id`,
        [checkId, runId, until, at],
      );
      if (moved.length > 0) return true;
      const { rows: now } = await db.query<{ same: boolean }>(
        `select status = 'deferred' and deferred_until = $2::timestamptz as same
           from public.checks where id = $1::uuid`,
        [checkId, until],
      );
      return now[0]?.same === true;
    },

    async resume(checkId, at) {
      const { rows: moved } = await db.query(
        `update public.checks
            set status = 'queued', started_at = null, progress = null, deferred_until = null,
                heartbeat_at = $2::timestamptz
          where id = $1::uuid and status = 'deferred'
          returning id`,
        [checkId, at],
      );
      if (moved.length > 0) return true;
      const { rows: now } = await db.query<{ status: string; inngest_run_id: string | null }>(
        `select status, inngest_run_id from public.checks where id = $1::uuid`,
        [checkId],
      );
      return now[0]?.status === 'queued' && now[0].inngest_run_id === null;
    },

    async reap(cutoff) {
      const { rows: r } = await db.query<{ check_id: string; site_id: string; reason: string }>(
        `select check_id, site_id, reason from public.reap_stalled_checks($1::timestamptz)`,
        [cutoff],
      );
      return r.map((x) => ({
        checkId: x.check_id,
        siteId: x.site_id,
        reason: x.reason as ReapedCheck['reason'],
      }));
    },

    async unresumed(cutoff) {
      const { rows } = await db.query<{ id: string }>(
        `select id from public.checks
          where status = 'deferred' and deferred_until < $1::timestamptz
          order by id`,
        [cutoff],
      );
      return rows.map((r) => r.id);
    },

    async checkOfRun(runId) {
      const r = await one(
        `select jsonb_build_object('id', id, 'site_id', site_id) as row
           from public.checks where inngest_run_id = $1`,
        [runId],
      );
      return r ? { checkId: String(r.id), siteId: String(r.site_id) } : null;
    },

    async siteOf(checkId) {
      const r = await one(
        `select jsonb_build_object('site_id', site_id) as row from public.checks where id = $1`,
        [checkId],
      );
      return r ? String(r.site_id) : null;
    },

    async progress(checkId, progress, at) {
      await db.query(
        `update public.checks set progress = $2::jsonb, heartbeat_at = $3::timestamptz
          where id = $1 and status = 'running'`,
        [checkId, JSON.stringify(progress), at],
      );
    },

    async check(checkId) {
      const r = await one(`select to_jsonb(c) as row from public.checks c where c.id = $1`, [
        checkId,
      ]);
      if (!r) throw new Error(`sql store: no check ${checkId}`);
      return checkFromRow(r);
    },

    async site(siteId) {
      const r = await one(
        `select to_jsonb(s) || jsonb_build_object('report_schedules',
                  (select to_jsonb(rs) from public.report_schedules rs where rs.site_id = s.id)) as row
           from public.sites s where s.id = $1`,
        [siteId],
      );
      if (!r) throw new Error(`sql store: no site ${siteId}`);
      return siteFromRow(r);
    },

    async requestSite(siteId) {
      const r = await one(
        `select jsonb_build_object('id', id, 'account_id', account_id, 'host', host,
                                   'next_check_at', next_check_at) as row
           from public.sites where id = $1`,
        [siteId],
      );
      if (!r) throw new Error(`sql store: no site ${siteId}`);
      return r as unknown as RequestSite;
    },

    async accountClock(accountId) {
      const r = await one(
        `select jsonb_build_object('state', state, 'tier', tier, 'past_due_tier', past_due_tier,
                                   'past_due_since', past_due_since, 'trial_variant', trial_variant,
                                   'trial_ends_at', trial_ends_at) as row
           from public.accounts where id = $1`,
        [accountId],
      );
      if (!r) throw new Error(`sql store: no account ${accountId}`);
      return clockFromAccountRow(r);
    },

    async previousGraded(siteId, checkId): Promise<CheckSide | null> {
      const r = await one(
        `select to_jsonb(c) as row from public.checks c
          where c.site_id = $1 and c.id <> $2 and c.status in ('finished', 'partial')
          order by c.finished_at desc, c.id desc limit 1`,
        [siteId, checkId],
      );
      return r ? graded(r, await untested([r])) : null;
    },

    async baselines(siteId, checkId) {
      const recent = await rows(
        `select to_jsonb(c) as row from public.checks c
          where c.site_id = $1 and c.id <> $2 and c.status in ('finished', 'partial')
          order by c.finished_at desc, c.id desc limit ${BASELINE_LOOKBACK}`,
        [siteId, checkId],
      );
      const counts = await untested(recent);
      return baselinesOf(recent.flatMap((r) => graded(r, counts) ?? []));
    },

    async fixes(siteId) {
      return (
        await rows(
          `select to_jsonb(f) - 'packet' as row from public.site_fixes f
            where f.site_id = $1 order by f.id`,
          [siteId],
        )
      ).map((r) => fixFromRow({ ...r, packet: null }));
    },

    async packets(fixIds) {
      const read = await rows(
        `select jsonb_build_object('id', id, 'packet', packet) as row
           from public.site_fixes where id = any($1::uuid[])`,
        [fixIds],
      );
      return new Map(read.map((r) => [String(r.id), packetOf(r)]));
    },

    async fixEvents(fixIds) {
      return (
        await rows(
          `select to_jsonb(e) as row from public.fix_events e where e.fix_id = any($1::uuid[]) order by e.id`,
          [fixIds],
        )
      ).map(fixEventFromRow);
    },

    async pageStates(checkId) {
      return statesOf(
        await rows(
          `select jsonb_build_object('url', url, 'without_js', without_js) as row
             from public.page_results where check_id = $1 and without_js is not null order by url`,
          [checkId],
        ),
      );
    },

    async batch(checkId, batch) {
      return (await one(
        `select to_jsonb(b) as row from public.crawl_batches b where b.check_id = $1 and b.batch = $2`,
        [checkId, batch],
      )) as CrawlBatchRow | null;
    },

    async batches(checkId) {
      return (await rows(
        `select to_jsonb(b) as row from public.crawl_batches b where b.check_id = $1 order by b.batch`,
        [checkId],
      )) as unknown as CrawlBatchRow[];
    },

    async upsertBatch(row) {
      const { rows: written } = await db.query(
        `insert into public.crawl_batches
           (check_id, batch, kind, nonce, status, posted_at, finished_at, summary, result_path)
         values ($1, $2, $3, $4, 'posted', $5::timestamptz, null, $6::jsonb, null)
         on conflict (check_id, batch) do update set
           kind = excluded.kind, nonce = excluded.nonce, status = excluded.status,
           posted_at = excluded.posted_at, finished_at = null, summary = excluded.summary,
           result_path = null
         where public.crawl_batches.status <> 'done'
         returning batch`,
        [row.check_id, row.batch, row.kind, row.nonce, row.posted_at, JSON.stringify(row.summary)],
      );
      if (written.length === 0) throw batchDone(row.check_id, row.batch);
    },

    async endBatch(checkId, batch, end) {
      // Like supabase-js's update: a field left out is not written.
      const sets = ['status = $3', 'finished_at = $4::timestamptz'];
      const params: unknown[] = [checkId, batch, end.status, end.finished_at];
      if (end.summary !== undefined) {
        params.push(JSON.stringify(end.summary));
        sets.push(`summary = $${params.length}::jsonb`);
      }
      if (end.result_path !== undefined) {
        params.push(end.result_path);
        sets.push(`result_path = $${params.length}`);
      }
      await db.query(
        `update public.crawl_batches set ${sets.join(', ')}
          where check_id = $1 and batch = $2 and status = 'posted'`,
        params,
      );
    },

    async insertQueued(row) {
      const { rows: r } = await db.query(
        `insert into public.checks
           (id, site_id, status, trigger, grade_version, queued_at, heartbeat_at, expires_at)
         values ($1, $2, 'queued', $3, $4, $5::timestamptz, $6::timestamptz, $7::timestamptz)
         on conflict (id) do nothing returning id`,
        [
          row.id,
          row.site_id,
          row.trigger,
          row.grade_version,
          row.queued_at,
          row.heartbeat_at,
          row.expires_at,
        ],
      );
      return r.length > 0;
    },
  };
}
