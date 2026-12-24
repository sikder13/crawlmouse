-- E-2 DRAFT (issue #492): big-site save fix, plus replay of a check that failed with persist_failed.
--
-- DRAFT FOR REVIEW ONLY. Not applied anywhere. Not in infra/supabase/migrations yet.
-- Proposed file name once approved: infra/supabase/migrations/20261223000001_e2_staged_persist.sql
--
-- What it changes (all additive; persist_built_check and claim_check are NOT replaced):
--   1. persist_chunks: adds E-2 row & text collections, kind ('rows'|'text'), byte_length,
--      staged_at, flushed, written_count, withheld_count, verified_fix_ids, and an index on
--      staged_at for stale-chunk cleanup.
--   2. persist_row_slices (new table): stores base64 byte slices (<= 1 MiB decoded per slice) of
--      any single oversized row in access_tests, fixes, fix_events, changes, or read, so no single
--      oversized row is ever sent or staged whole.
--   3. persist_state (new table): holds per-check lineage IDs and withheld fix IDs between
--      begin_staged_persist, the bounded flush calls, and finish_staged_check.
--   4. Staging functions (each bounded to <= 1 MiB per call; accept running or failed+persist_failed):
--        - stage_check_rows: extended with E-2 row collections, byte bound, and replay status.
--        - stage_check_text: stages one <= 1 MiB base64 slice of a text collection.
--        - stage_check_row_slice: stages one <= 1 MiB base64 slice of a single oversized row.
--        - clear_staged_check: clears all staged pieces and state for a running or failed check.
--   5. Bounded multi-statement persist flow (no single statement processes an entire 11 MB result):
--        - begin_staged_persist: locks site+check, validates piece counts/bytes (without decoding
--          large payloads), enforces replay gates (not_persist_failed, site_busy, newer_result),
--          creates partitions + lineages, computes initial fix watermark, records persist_state.
--        - flush_check_chunk: writes ONE staged row chunk (page_results, link_edges, access_tests,
--          fixes, fix_events, changes) with exact persist_built_check rules and per-chunk watermark
--          re-check for fixes; marks the chunk flushed idempotently.
--        - flush_check_row_slice: reassembles and writes ONE oversized row from persist_row_slices;
--          marks it flushed idempotently.
--        - flush_check_column: reassembles and writes ONE large JSONB column on checks
--          (diff_inputs, structure, without_js, content, signals, crawlers, stack, competitors);
--          marks it flushed idempotently.
--        - finish_staged_check: verifies all flushable pieces are flushed, writes remaining small
--          fields (coverage, technical_seo, ai_readability, map_path, usage_event), computes exact
--          counts and verified list, moves check to finished/partial, and deletes all staged pieces.
--   6. Cleanup of failed/stopped replays:
--        - fail_check: also deletes persist_chunks, persist_row_slices, and persist_state for
--          already-failed checks matching (p_check/p_run, p_reason), so a failed replay cleans up.
--        - reap_stalled_checks: also cleans persist_row_slices and persist_state for reaped checks,
--          and sweeps stale staged pieces (staged_at < p_cutoff) belonging to non-running checks.
--
--   7. Revision 2 (review points):
--        - Replay after a partly finished save: page_results, link_edges, access_tests, fix_events and
--          changes are inserted with ON CONFLICT DO NOTHING, and rows already stored for THIS check
--          count as written. A conflicting row of another check is not counted, so the count check
--          still fails.
--        - stage_check_rows has no byte limit for the legacy collections page_results, link_edges and
--          access_tests, as in production. The 1 MiB bound applies only to the new E-2 collections;
--          an oversized single new-collection row goes through stage_check_row_slice.
--        - fixes pieces must all be flushed before any fix_events or changes piece.
--        - checks.persist_replay marks a replay in progress; reap_stalled_checks turns a crashed
--          replay back into failed/persist_failed so it can be replayed again.
--   KNOWN LIMIT: flush_check_column rebuilds and writes one whole checks column in one statement.
--   Postgres stores a jsonb column as one value, so a column cannot be written in bounded pieces
--   without changing what is stored. If most of an 11 MB result sits in one column, that one
--   statement handles it. Local synthetic timings are not proof; the proof is a staging replay of
--   the real VisitDenmark file with the 8-second limit on.
--   Order of operations: migration first, then code. Rollback: code first, then SQL. Both with no
--   audit in flight.
--
-- statement_timeout is not changed anywhere. No result data is dropped or trimmed.
-- Every statement is re-runnable. The rollback is e2-rollback-draft.sql.

begin;

-- Fail fast instead of queueing audits and page loads behind a lock held on checks.
set local lock_timeout = '5s';

-- ─── 1. persist_chunks: more collections, kind, byte_length, staged_at, flush tracking ───────────

alter table public.persist_chunks add column if not exists kind text not null default 'rows';
alter table public.persist_chunks add column if not exists byte_length integer not null default 0;
alter table public.persist_chunks add column if not exists staged_at timestamptz not null default now();
alter table public.persist_chunks add column if not exists flushed boolean not null default false;
alter table public.persist_chunks add column if not exists written_count integer not null default 0;
alter table public.persist_chunks add column if not exists withheld_count integer not null default 0;
alter table public.persist_chunks add column if not exists verified_fix_ids uuid[] not null default '{}';

create index if not exists persist_chunks_staged_at_idx on public.persist_chunks (staged_at);

alter table public.persist_chunks drop constraint if exists persist_chunks_kind;
alter table public.persist_chunks add constraint persist_chunks_kind
  check (kind in ('rows', 'text'));

alter table public.persist_chunks drop constraint if exists persist_chunks_byte_length;
alter table public.persist_chunks add constraint persist_chunks_byte_length
  check (byte_length >= 0);

alter table public.persist_chunks drop constraint if exists persist_chunks_collection_check;
alter table public.persist_chunks add constraint persist_chunks_collection_check
  check (collection in (
    -- migration 008
    'page_results', 'link_edges', 'access_tests',
    -- E-2 row collections
    'fixes', 'fix_events', 'changes', 'read',
    -- E-2 text collections
    'check', 'check.coverage', 'check.technical_seo', 'check.ai_readability', 'check.structure',
    'check.without_js', 'check.content', 'check.signals', 'check.crawlers', 'check.stack',
    'check.competitors', 'lineages', 'usage_event', 'diff_inputs', 'map_path', 'staged'));

alter table public.persist_chunks drop constraint if exists persist_chunks_kind_collection;
alter table public.persist_chunks add constraint persist_chunks_kind_collection
  check ((kind = 'text') = (collection not in ('page_results', 'link_edges', 'access_tests',
                                               'fixes', 'fix_events', 'changes', 'read')));

alter table public.persist_chunks drop constraint if exists persist_chunks_text_strings;
alter table public.persist_chunks add constraint persist_chunks_text_strings
  check (kind <> 'text' or not jsonb_path_exists(rows, '$[*] ? (@.type() != "string")'));

-- Replay marker: set when begin_staged_persist moves a persist_failed check back to running for a
-- replay, cleared by finish_staged_check. If that replay crashes, reap_stalled_checks marks the check
-- persist_failed again (instead of stalled/not_started) so it can be replayed again. An ordinary
-- stalled check never has this marker.
alter table public.checks add column if not exists persist_replay boolean not null default false;

-- ─── 2. persist_row_slices: byte slices of any single oversized row ──────────────────────────────

create table if not exists public.persist_row_slices (
  check_id uuid not null references public.checks (id) on delete cascade,
  collection text not null check (collection in ('access_tests', 'fixes', 'fix_events', 'changes', 'read')),
  row_index integer not null check (row_index between 0 and 100000),
  chunk integer not null check (chunk between 0 and 100000),
  parts jsonb not null check (
    jsonb_typeof(parts) = 'array'
    and not jsonb_path_exists(parts, '$[*] ? (@.type() != "string")')
  ),
  byte_length integer not null check (byte_length between 0 and 1048576),
  staged_at timestamptz not null default now(),
  flushed boolean not null default false,
  written_count integer not null default 0,
  withheld_count integer not null default 0,
  verified_fix_ids uuid[] not null default '{}',
  primary key (check_id, collection, row_index, chunk)
);

create index if not exists persist_row_slices_staged_at_idx on public.persist_row_slices (staged_at);

alter table public.persist_row_slices enable row level security;
revoke all on table public.persist_row_slices from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.persist_row_slices to service_role;

do $$
begin
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'crawl_worker') then
    revoke all on table public.persist_row_slices from crawl_worker;
  end if;
end;
$$;

-- ─── 3. persist_state: per-check state across bounded flush calls ────────────────────────────────

create table if not exists public.persist_state (
  check_id uuid primary key references public.checks (id) on delete cascade,
  grading_lineage_id uuid not null references public.measurement_lineages (id),
  fetching_lineage_id uuid not null references public.measurement_lineages (id),
  withheld_fix_ids uuid[] not null default '{}',
  started_at timestamptz not null default now()
);

alter table public.persist_state enable row level security;
revoke all on table public.persist_state from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.persist_state to service_role;

do $$
begin
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'crawl_worker') then
    revoke all on table public.persist_state from crawl_worker;
  end if;
end;
$$;

-- ─── 4. stage_check_rows: E-2 collections, byte bound, and replay status ─────────────────────────

create or replace function public.stage_check_rows(p_check uuid, p_collection text, p_chunk integer,
                                                   p_rows jsonb)
returns boolean
language plpgsql
volatile
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_status text;
  v_reason text;
  v_bytes integer;
  v_limit integer;
begin
  if p_collection is null
     or p_collection not in ('page_results', 'link_edges', 'access_tests',
                             'fixes', 'fix_events', 'changes', 'read')
     or p_chunk is null or p_chunk < 0 or p_chunk > 100000
     or jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'stage_check_rows: a collection, a chunk number and an array of rows are required'
      using errcode = '22023';
  end if;

  v_bytes := octet_length(p_rows::text);
  -- New E-2 collections stay within 1 MiB per piece; a single oversized new-collection row is staged
  -- with stage_check_row_slice instead. The legacy collections (page_results, link_edges,
  -- access_tests) keep production's behaviour: NO byte limit, so applying this migration cannot
  -- reject a piece the current app sends (the app cuts pieces at 1 MiB of compact JSON but sends one
  -- oversized row whole, and jsonb text can be larger than compact JSON).
  v_limit := 1048576;
  if p_collection in ('fixes', 'fix_events', 'changes', 'read') and v_bytes > v_limit then
    raise exception 'stage_check_rows: a piece of % is % bytes, over %', p_collection, v_bytes, v_limit
      using errcode = '22023';
  end if;

  select status, failure_reason into v_status, v_reason
    from public.checks where id = p_check for share;
  if not found then
    raise exception 'stage_check_rows: check % not found', p_check using errcode = 'P0002';
  end if;
  if v_status in ('finished', 'partial') then
    return false;
  end if;
  if v_status <> 'running'
     and not (v_status = 'failed' and v_reason = 'persist_failed') then
    raise exception 'stage_check_rows: check % is %, not running', p_check, v_status
      using errcode = '55000';
  end if;
  if p_chunk = 0 then
    delete from public.persist_chunks where check_id = p_check and collection = p_collection;
  end if;
  insert into public.persist_chunks (
    check_id, collection, chunk, rows, kind, byte_length, staged_at, flushed,
    written_count, withheld_count, verified_fix_ids)
  values (p_check, p_collection, p_chunk, p_rows, 'rows', v_bytes, now(), false, 0, 0, '{}')
  on conflict (check_id, collection, chunk) do update
     set rows = excluded.rows,
         kind = 'rows',
         byte_length = excluded.byte_length,
         staged_at = excluded.staged_at,
         flushed = false,
         written_count = 0,
         withheld_count = 0,
         verified_fix_ids = '{}';
  return true;
end;
$$;

-- ─── 5. stage_check_text: one <= 1 MiB piece of a text collection ────────────────────────────────

create or replace function public.stage_check_text(p_check uuid, p_collection text, p_chunk integer,
                                                   p_parts jsonb)
returns boolean
language plpgsql
volatile
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_status text;
  v_reason text;
  v_part text;
  v_bytes integer := 0;
begin
  if p_collection is null
     or p_collection not in ('check', 'check.coverage', 'check.technical_seo',
                             'check.ai_readability', 'check.structure', 'check.without_js',
                             'check.content', 'check.signals', 'check.crawlers', 'check.stack',
                             'check.competitors', 'lineages', 'usage_event', 'diff_inputs',
                             'map_path', 'staged')
     or p_chunk is null or p_chunk < 0 or p_chunk > 100000
     or jsonb_typeof(p_parts) is distinct from 'array' then
    raise exception 'stage_check_text: a text collection, a chunk number and an array of base64 pieces are required'
      using errcode = '22023';
  end if;
  for v_part in select value from jsonb_array_elements_text(p_parts) loop
    begin
      v_bytes := v_bytes + octet_length(decode(v_part, 'base64'));
      if replace(encode(decode(v_part, 'base64'), 'base64'), E'\n', '') <> replace(v_part, E'\n', '') then
        raise exception 'bad base64';
      end if;
    exception when others then
      raise exception 'stage_check_text: a piece of % is not base64', p_collection
        using errcode = '22023';
    end;
  end loop;
  if v_bytes > 1048576 then
    raise exception 'stage_check_text: a piece of % is % bytes, over 1048576', p_collection, v_bytes
      using errcode = '22023';
  end if;

  select status, failure_reason into v_status, v_reason
    from public.checks where id = p_check for share;
  if not found then
    raise exception 'stage_check_text: check % not found', p_check using errcode = 'P0002';
  end if;
  if v_status in ('finished', 'partial') then
    return false;
  end if;
  if v_status <> 'running'
     and not (v_status = 'failed' and v_reason = 'persist_failed') then
    raise exception 'stage_check_text: check % is %, not running', p_check, v_status
      using errcode = '55000';
  end if;
  if p_chunk = 0 then
    delete from public.persist_chunks where check_id = p_check and collection = p_collection;
  end if;
  insert into public.persist_chunks (
    check_id, collection, chunk, rows, kind, byte_length, staged_at, flushed,
    written_count, withheld_count, verified_fix_ids)
  values (p_check, p_collection, p_chunk, p_parts, 'text', v_bytes, now(), false, 0, 0, '{}')
  on conflict (check_id, collection, chunk) do update
     set rows = excluded.rows,
         kind = 'text',
         byte_length = excluded.byte_length,
         staged_at = excluded.staged_at,
         flushed = false,
         written_count = 0,
         withheld_count = 0,
         verified_fix_ids = '{}';
  return true;
end;
$$;

-- ─── 6. stage_check_row_slice: one <= 1 MiB slice of a single oversized row ──────────────────────

create or replace function public.stage_check_row_slice(p_check uuid, p_collection text,
                                                        p_row_index integer, p_chunk integer,
                                                        p_parts jsonb)
returns boolean
language plpgsql
volatile
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_status text;
  v_reason text;
  v_part text;
  v_bytes integer := 0;
begin
  if p_collection is null
     or p_collection not in ('access_tests', 'fixes', 'fix_events', 'changes', 'read')
     or p_row_index is null or p_row_index < 0 or p_row_index > 100000
     or p_chunk is null or p_chunk < 0 or p_chunk > 100000
     or jsonb_typeof(p_parts) is distinct from 'array' then
    raise exception 'stage_check_row_slice: collection, row_index, chunk and an array of base64 pieces are required'
      using errcode = '22023';
  end if;
  for v_part in select value from jsonb_array_elements_text(p_parts) loop
    begin
      v_bytes := v_bytes + octet_length(decode(v_part, 'base64'));
      if replace(encode(decode(v_part, 'base64'), 'base64'), E'\n', '') <> replace(v_part, E'\n', '') then
        raise exception 'bad base64';
      end if;
    exception when others then
      raise exception 'stage_check_row_slice: a piece of %[%] is not base64', p_collection, p_row_index
        using errcode = '22023';
    end;
  end loop;
  if v_bytes > 1048576 then
    raise exception 'stage_check_row_slice: a piece of %[%] is % bytes, over 1048576',
      p_collection, p_row_index, v_bytes using errcode = '22023';
  end if;

  select status, failure_reason into v_status, v_reason
    from public.checks where id = p_check for share;
  if not found then
    raise exception 'stage_check_row_slice: check % not found', p_check using errcode = 'P0002';
  end if;
  if v_status in ('finished', 'partial') then
    return false;
  end if;
  if v_status <> 'running'
     and not (v_status = 'failed' and v_reason = 'persist_failed') then
    raise exception 'stage_check_row_slice: check % is %, not running', p_check, v_status
      using errcode = '55000';
  end if;
  if p_chunk = 0 then
    delete from public.persist_row_slices
     where check_id = p_check and collection = p_collection and row_index = p_row_index;
  end if;
  insert into public.persist_row_slices (
    check_id, collection, row_index, chunk, parts, byte_length, staged_at, flushed,
    written_count, withheld_count, verified_fix_ids)
  values (p_check, p_collection, p_row_index, p_chunk, p_parts, v_bytes, now(), false, 0, 0, '{}')
  on conflict (check_id, collection, row_index, chunk) do update
     set parts = excluded.parts,
         byte_length = excluded.byte_length,
         staged_at = excluded.staged_at,
         flushed = false,
         written_count = 0,
         withheld_count = 0,
         verified_fix_ids = '{}';
  return true;
end;
$$;

-- ─── 7. clear_staged_check: remove all staged pieces for a running or failed check ───────────────

create or replace function public.clear_staged_check(p_check uuid)
returns integer
language plpgsql
volatile
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_status text;
  v_n1 integer := 0;
  v_n2 integer := 0;
  v_n3 integer := 0;
begin
  select status into v_status from public.checks where id = p_check for share;
  if not found then
    raise exception 'clear_staged_check: check % not found', p_check using errcode = 'P0002';
  end if;
  if v_status in ('finished', 'partial') then
    return 0;
  end if;
  delete from public.persist_chunks where check_id = p_check;
  get diagnostics v_n1 = row_count;
  delete from public.persist_row_slices where check_id = p_check;
  get diagnostics v_n2 = row_count;
  delete from public.persist_state where check_id = p_check;
  get diagnostics v_n3 = row_count;
  return v_n1 + v_n2 + v_n3;
end;
$$;

-- ─── 8. fail_check & reap_stalled_checks: also clean up replay/stale staged pieces ───────────────

create or replace function public.fail_check(p_check uuid, p_reason text, p_run text default null)
returns boolean
language plpgsql
volatile
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_moved boolean;
  v_already boolean;
begin
  if p_reason is null or not (p_reason = any (public.check_failure_reasons())) then
    raise exception 'fail_check: the reason is not one of check_failure_reasons()'
      using errcode = '22023';
  end if;
  with failed as (
    update public.checks c
       set status = 'failed',
           failure_reason = p_reason,
           finished_at = date_trunc('milliseconds', now()),
           started_at = coalesce(c.started_at, date_trunc('milliseconds', now())),
           progress = null,
           deferred_until = null,
           persist_replay = false
     where c.status in ('queued', 'running', 'deferred')
       and case when p_check is not null then c.id = p_check else c.inngest_run_id = p_run end
    returning c.id
  ), already_failed as (
    select c.id from public.checks c
     where c.status = 'failed' and c.failure_reason = p_reason
       and case when p_check is not null then c.id = p_check else c.inngest_run_id = p_run end
  ), target_ids as (
    select id from failed
    union
    select id from already_failed
  ), released as (
    update public.crawl_batches b
       set status = 'released'
     where b.check_id in (select f.id from failed f) and b.status = 'posted'
  ), unstaged_chunks as (
    delete from public.persist_chunks s where s.check_id in (select id from target_ids)
  ), unstaged_slices as (
    delete from public.persist_row_slices s where s.check_id in (select id from target_ids)
  ), unstaged_state as (
    delete from public.persist_state s where s.check_id in (select id from target_ids)
  ), cleared_replay as (
    -- An already-failed check (same reason, repeated call) is not updated by the failed CTE above;
    -- clear its replay marker here so no failed check keeps persist_replay set.
    update public.checks c
       set persist_replay = false
     where c.id in (select id from already_failed)
       and c.persist_replay
  )
  select exists (select 1 from failed), exists (select 1 from already_failed)
    into v_moved, v_already;
  return v_moved or v_already;
end;
$$;

create or replace function public.reap_stalled_checks(p_cutoff timestamptz)
returns table (check_id uuid, site_id uuid, reason text)
language plpgsql
volatile
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_not_started constant text := 'not_started';
  v_stalled constant text := 'stalled';
begin
  if not (array[v_not_started, v_stalled] <@ public.check_failure_reasons()) then
    raise exception 'reap_stalled_checks: not_started and stalled are not both in check_failure_reasons()'
      using errcode = '22023';
  end if;
  return query
  with reaped as (
    update public.checks c
       set status = 'failed',
           failure_reason = case when c.persist_replay then 'persist_failed'
                                 when c.inngest_run_id is null then v_not_started
                                 else v_stalled end,
           persist_replay = false,
           finished_at = date_trunc('milliseconds', now()),
           started_at = coalesce(c.started_at, date_trunc('milliseconds', now())),
           progress = null
     where c.status in ('queued', 'running')
       and coalesce(c.heartbeat_at, c.queued_at) < p_cutoff
    returning c.id, c.site_id, c.failure_reason
  ), released as (
    update public.crawl_batches b
       set status = 'released'
     where b.check_id in (select r.id from reaped r) and b.status = 'posted'
  ), unstaged_chunks as (
    delete from public.persist_chunks s
     where s.check_id in (select r.id from reaped r)
        or (s.staged_at < p_cutoff
            and exists (select 1 from public.checks c
                         where c.id = s.check_id and c.status <> 'running'))
  ), unstaged_slices as (
    delete from public.persist_row_slices s
     where s.check_id in (select r.id from reaped r)
        or (s.staged_at < p_cutoff
            and exists (select 1 from public.checks c
                         where c.id = s.check_id and c.status <> 'running'))
  ), unstaged_state as (
    delete from public.persist_state s
     where s.check_id in (select r.id from reaped r)
        or (s.started_at < p_cutoff
            and exists (select 1 from public.checks c
                         where c.id = s.check_id and c.status <> 'running'))
  )
  select r.id, r.site_id, r.failure_reason from reaped r;
end;
$$;

-- ─── 9. Internal helper: write one bounded array of rows for a collection ────────────────────────
-- Reuses persist_built_check's exact validation, watermark, upsert, and row-count rules for a
-- single chunk or a single reassembled oversized row. Revoked from all non-owner roles.

create or replace function public._e2_write_collection_rows(
  p_check uuid,
  p_site uuid,
  p_month date,
  p_fetching uuid,
  p_collection text,
  p_rows jsonb,
  p_withheld uuid[]
)
returns table (written integer, withheld integer, verified_fix_ids uuid[], new_withheld uuid[])
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_n bigint := 0;
  v_existing bigint := 0;
  v_skipped bigint := 0;
  v_total bigint := jsonb_array_length(p_rows);
  v_verified uuid[] := '{}';
  v_new_withheld uuid[] := '{}';
  v_eff_withheld uuid[] := coalesce(p_withheld, '{}');
begin
  if p_collection = 'page_results' then
    if exists (select 1 from jsonb_array_elements(p_rows) e
                where (e ->> 'check_id')::uuid is distinct from p_check) then
      raise exception '_e2_write_collection_rows: a page_results row names another check than %', p_check
        using errcode = '22023';
    end if;
    select count(*) into v_existing
      from jsonb_array_elements(p_rows) e
     where exists (select 1 from public.page_results x
                    where x.check_id = p_check and x.check_month = p_month
                      and x.url_hash = encode(sha256(convert_to(e ->> 'url', 'UTF8')), 'hex'));
    insert into public.page_results (
      check_id, check_month, lineage_id, url, template_key, kind, status_code, depth, links_in,
      links_out, pagerank_share, is_orphan, js_only, found_via, sitemap_lastmod, suggested_parent_url,
      sampled, without_js, crawlers_reached, crawlers_reading_text, content_failures, final_url,
      redirect, canonical_declared, hreflang, content_simhash, is_html, links_read, robots_search,
      title, meta_description, identity_sent, source_ip_class, request_headers, headers)
    select p_check, p_month, p_fetching, r.url, r.template_key, r.kind, r.status_code,
           r.depth, r.links_in, r.links_out, r.pagerank_share, r.is_orphan, r.js_only, r.found_via,
           r.sitemap_lastmod, r.suggested_parent_url, r.sampled, r.without_js, r.crawlers_reached,
           r.crawlers_reading_text, r.content_failures, r.final_url, r.redirect,
           r.canonical_declared, r.hreflang, r.content_simhash, r.is_html, r.links_read,
           r.robots_search, r.title, r.meta_description, r.identity_sent, r.source_ip_class,
           r.request_headers, r.headers
      from jsonb_to_recordset(p_rows) as r (
        url text, template_key text, kind text, status_code smallint, depth integer,
        links_in integer, links_out integer, pagerank_share double precision, is_orphan boolean,
        js_only boolean, found_via text, sitemap_lastmod date, suggested_parent_url text,
        sampled boolean, without_js jsonb, crawlers_reached integer, crawlers_reading_text integer,
        content_failures text[], final_url text, redirect jsonb, canonical_declared jsonb,
        hreflang jsonb, content_simhash text, is_html boolean, links_read boolean,
        robots_search jsonb, title jsonb, meta_description jsonb, identity_sent text,
        source_ip_class text, request_headers jsonb, headers jsonb)
    on conflict do nothing;
    get diagnostics v_n = row_count;
    -- A replay after a partly finished save re-sends rows this check already committed. Those are
    -- ignored (as the app's upsert with ignoreDuplicates does) and counted as written. The key
    -- (check_id, url_hash, check_month) includes check_id, so an existing row is always this check's.
    if v_n + v_existing <> v_total then
      raise exception '_e2_write_collection_rows: wrote % of % page_results', v_n + v_existing, v_total
        using errcode = 'P0001';
    end if;

  elsif p_collection = 'link_edges' then
    if exists (select 1 from jsonb_array_elements(p_rows) e
                where (e ->> 'check_id')::uuid is distinct from p_check) then
      raise exception '_e2_write_collection_rows: a link_edges row names another check than %', p_check
        using errcode = '22023';
    end if;
    select count(*) into v_existing
      from jsonb_array_elements(p_rows) e
     where exists (select 1 from public.link_edges x
                    where x.check_id = p_check and x.check_month = p_month
                      and x.from_hash = encode(sha256(convert_to(e ->> 'from_url', 'UTF8')), 'hex')
                      and x.to_hash = encode(sha256(convert_to(e ->> 'to_url', 'UTF8')), 'hex'));
    insert into public.link_edges (check_id, check_month, lineage_id, from_url, to_url, anchor_text,
                                   is_generic_anchor, js_only)
    select p_check, p_month, p_fetching, r.from_url, r.to_url, r.anchor_text,
           r.is_generic_anchor, r.js_only
      from jsonb_to_recordset(p_rows) as r (
        from_url text, to_url text, anchor_text text, is_generic_anchor boolean, js_only boolean)
    on conflict do nothing;
    get diagnostics v_n = row_count;
    -- Key (check_id, from_hash, to_hash, check_month): an existing row is always this check's.
    if v_n + v_existing <> v_total then
      raise exception '_e2_write_collection_rows: wrote % of % link_edges', v_n + v_existing, v_total
        using errcode = 'P0001';
    end if;

  elsif p_collection = 'access_tests' then
    if exists (select 1 from jsonb_array_elements(p_rows) e
                where (e ->> 'check_id')::uuid is distinct from p_check) then
      raise exception '_e2_write_collection_rows: an access_tests row names another check than %', p_check
        using errcode = '22023';
    end if;
    select count(*) into v_existing
      from jsonb_to_recordset(p_rows) as r (id uuid)
     where exists (select 1 from public.access_tests x
                    where x.id = r.id and x.check_month = p_month and x.check_id = p_check);
    insert into public.access_tests (
      id, check_id, check_month, lineage_id, ua, page_url, template_key, tested_at, verdict,
      evidence_class, identity_sent, source_ip_class, limitations, cause, request_headers, raw_status,
      final_url, headers, byte_count, word_count, body_excerpt, method, http_version, identity_role,
      tagged, witness, fly_region, request_signing, signature_verified, worker_release, timing)
    select r.id, p_check, p_month, p_fetching, r.ua, r.page_url, r.template_key,
           r.tested_at, r.verdict, r.evidence_class, r.identity_sent, r.source_ip_class,
           r.limitations, r.cause, r.request_headers, r.raw_status, r.final_url, r.headers,
           r.byte_count, r.word_count, r.body_excerpt, r.method, r.http_version, r.identity_role,
           r.tagged, r.witness, r.fly_region, r.request_signing, r.signature_verified,
           r.worker_release, r.timing
      from jsonb_to_recordset(p_rows) as r (
        id uuid, ua text, page_url text, template_key text, tested_at timestamptz, verdict text,
        evidence_class text, identity_sent text, source_ip_class text, limitations text[],
        cause text, request_headers jsonb, raw_status smallint, final_url text, headers jsonb,
        byte_count integer, word_count integer, body_excerpt text, method text, http_version text,
        identity_role text, tagged boolean, witness jsonb, fly_region text, request_signing text,
        signature_verified text, worker_release text, timing jsonb)
    on conflict do nothing;
    get diagnostics v_n = row_count;
    -- Key (id, check_month): an existing row counts only if it belongs to this check.
    if v_n + v_existing <> v_total then
      raise exception '_e2_write_collection_rows: wrote % of % access_tests', v_n + v_existing, v_total
        using errcode = 'P0001';
    end if;

  elsif p_collection = 'fixes' then
    if exists (select 1 from jsonb_array_elements(p_rows) e
                where (e ->> 'site_id')::uuid is distinct from p_site) then
      raise exception '_e2_write_collection_rows: a fix names another site than check %''s', p_check
        using errcode = '22023';
    end if;

    -- Re-check the watermark for any fix in this batch that was in staged 'read', locking those
    -- fixes in id order so a concurrent mark_fix_done cannot race this batch.
    perform 1 from public.site_fixes f
      where f.id in (
        select (r ->> 'fix_id')::uuid
          from public.persist_chunks c, jsonb_array_elements(c.rows) r
         where c.check_id = p_check and c.collection = 'read'
           and (r ->> 'fix_id')::uuid in (select (e ->> 'id')::uuid from jsonb_array_elements(p_rows) e)
        union
        select (v.row ->> 'fix_id')::uuid
          from (
            select convert_from(
                     string_agg(decode(e.value, 'base64'), ''::bytea order by s.chunk, e.ord),
                     'UTF8')::jsonb as row
              from public.persist_row_slices s
             cross join lateral jsonb_array_elements_text(s.parts) with ordinality as e(value, ord)
             where s.check_id = p_check and s.collection = 'read'
             group by s.row_index
          ) v
         where (v.row ->> 'fix_id')::uuid in (select (e ->> 'id')::uuid from jsonb_array_elements(p_rows) e)
      )
      order by f.id
      for update;

    with batch_ids as (
      select distinct (e ->> 'id')::uuid as fix_id
        from jsonb_array_elements(p_rows) e
    ), read_entries as (
      select (r ->> 'fix_id')::uuid as fix_id, (r ->> 'last_event_id')::uuid as read_last
        from public.persist_chunks c, jsonb_array_elements(c.rows) r
       where c.check_id = p_check and c.collection = 'read'
         and (r ->> 'fix_id')::uuid in (select fix_id from batch_ids)
      union all
      select (v.row ->> 'fix_id')::uuid, (v.row ->> 'last_event_id')::uuid
        from (
          select convert_from(
                   string_agg(decode(e.value, 'base64'), ''::bytea order by s.chunk, e.ord),
                   'UTF8')::jsonb as row
            from public.persist_row_slices s
           cross join lateral jsonb_array_elements_text(s.parts) with ordinality as e(value, ord)
           where s.check_id = p_check and s.collection = 'read'
           group by s.row_index
        ) v
       where (v.row ->> 'fix_id')::uuid in (select fix_id from batch_ids)
    )
    select coalesce(array_agg(distinct x.fix_id), '{}') into v_new_withheld
      from read_entries x
     where x.fix_id <> all (v_eff_withheld)
       and (select e.id from public.fix_events e
             where e.fix_id = x.fix_id and e.check_id is distinct from p_check
             order by e.at desc, e.id desc
             limit 1) is distinct from x.read_last;

    if cardinality(v_new_withheld) > 0 then
      v_eff_withheld := v_eff_withheld || v_new_withheld;
    end if;

    insert into public.site_fixes (
      id, site_id, fingerprint, number, type, section, title, detail, recommendation_class, status,
      last_state, last_measured_check_id, first_seen_check_id, confidence, affected_pages,
      template_key, crawler_uas, rank, effect, effort, before_after, packet, gone)
    select r.id, p_site, r.fingerprint, r.number, r.type, r.section, r.title, r.detail,
           r.recommendation_class, r.status, r.last_state, r.last_measured_check_id,
           r.first_seen_check_id, r.confidence, r.affected_pages, r.template_key, r.crawler_uas,
           r.rank, r.effect, r.effort, r.before_after, r.packet, r.gone
      from jsonb_to_recordset(p_rows) as r (
        id uuid, fingerprint text, number integer, type text, section text, title text, detail text,
        recommendation_class text, status text, last_state text, last_measured_check_id uuid,
        first_seen_check_id uuid, confidence text, affected_pages integer, template_key text,
        crawler_uas text[], rank integer, effect jsonb, effort jsonb, before_after jsonb,
        packet jsonb, gone jsonb)
     where r.id <> all (v_eff_withheld)
    on conflict (id) do update
       set fingerprint = excluded.fingerprint, number = excluded.number, type = excluded.type,
           section = excluded.section, title = excluded.title, detail = excluded.detail,
           recommendation_class = excluded.recommendation_class, status = excluded.status,
           last_state = excluded.last_state,
           last_measured_check_id = excluded.last_measured_check_id,
           first_seen_check_id = excluded.first_seen_check_id, confidence = excluded.confidence,
           affected_pages = excluded.affected_pages, template_key = excluded.template_key,
           crawler_uas = excluded.crawler_uas, rank = excluded.rank, effect = excluded.effect,
           effort = excluded.effort, before_after = excluded.before_after, packet = excluded.packet,
           gone = excluded.gone
     where public.site_fixes.site_id = excluded.site_id;
    get diagnostics v_n = row_count;
    select count(*) into v_skipped from jsonb_array_elements(p_rows) e
     where (e ->> 'id')::uuid = any (v_eff_withheld);
    if v_n + v_skipped <> v_total then
      raise exception '_e2_write_collection_rows: wrote % and withheld % of % fixes', v_n, v_skipped, v_total
        using errcode = 'P0001';
    end if;

  elsif p_collection = 'fix_events' then
    if exists (select 1 from jsonb_array_elements(p_rows) e
                where not exists (select 1 from public.site_fixes f
                                   where f.id = (e ->> 'fix_id')::uuid and f.site_id = p_site)) then
      raise exception '_e2_write_collection_rows: an event names a fix of another site than check %''s', p_check
        using errcode = '22023';
    end if;

    -- Re-check the watermark again before writing fix_events, with the same rule and locking as the
    -- fixes batch: a fix marked done after its own fixes row was flushed, but before its fix_events
    -- are written, is withheld too. Newly withheld ids are returned and saved to persist_state.
    -- Only fixes in staged 'read' are compared; those fixes are locked in id order so a
    -- concurrent mark_fix_done cannot race this write.
    perform 1 from public.site_fixes f
      where f.id in (
        select (r ->> 'fix_id')::uuid
          from public.persist_chunks c, jsonb_array_elements(c.rows) r
         where c.check_id = p_check and c.collection = 'read'
           and (r ->> 'fix_id')::uuid in (select (e ->> 'fix_id')::uuid from jsonb_array_elements(p_rows) e)
        union
        select (v.row ->> 'fix_id')::uuid
          from (
            select convert_from(
                     string_agg(decode(e.value, 'base64'), ''::bytea order by s.chunk, e.ord),
                     'UTF8')::jsonb as row
              from public.persist_row_slices s
             cross join lateral jsonb_array_elements_text(s.parts) with ordinality as e(value, ord)
             where s.check_id = p_check and s.collection = 'read'
             group by s.row_index
          ) v
         where (v.row ->> 'fix_id')::uuid in (select (e ->> 'fix_id')::uuid from jsonb_array_elements(p_rows) e)
      )
      order by f.id
      for update;

    with batch_ids as (
      select distinct (e ->> 'fix_id')::uuid as fix_id
        from jsonb_array_elements(p_rows) e
    ), read_entries as (
      select (r ->> 'fix_id')::uuid as fix_id, (r ->> 'last_event_id')::uuid as read_last
        from public.persist_chunks c, jsonb_array_elements(c.rows) r
       where c.check_id = p_check and c.collection = 'read'
         and (r ->> 'fix_id')::uuid in (select fix_id from batch_ids)
      union all
      select (v.row ->> 'fix_id')::uuid, (v.row ->> 'last_event_id')::uuid
        from (
          select convert_from(
                   string_agg(decode(e.value, 'base64'), ''::bytea order by s.chunk, e.ord),
                   'UTF8')::jsonb as row
            from public.persist_row_slices s
           cross join lateral jsonb_array_elements_text(s.parts) with ordinality as e(value, ord)
           where s.check_id = p_check and s.collection = 'read'
           group by s.row_index
        ) v
       where (v.row ->> 'fix_id')::uuid in (select fix_id from batch_ids)
    )
    select coalesce(array_agg(distinct x.fix_id), '{}') into v_new_withheld
      from read_entries x
     where x.fix_id <> all (v_eff_withheld)
       and (select e.id from public.fix_events e
             where e.fix_id = x.fix_id and e.check_id is distinct from p_check
             order by e.at desc, e.id desc
             limit 1) is distinct from x.read_last;

    if cardinality(v_new_withheld) > 0 then
      v_eff_withheld := v_eff_withheld || v_new_withheld;
    end if;
    select count(*) into v_existing
      from jsonb_to_recordset(p_rows) as r (id uuid, fix_id uuid)
     where r.fix_id <> all (v_eff_withheld)
       and exists (select 1 from public.fix_events x
                     join public.site_fixes f on f.id = x.fix_id
                    where x.id = r.id and f.site_id = p_site
                      and (x.check_id = p_check or x.check_id is null));
    insert into public.fix_events (id, fix_id, at, kind, by_seat_id, check_id)
    select r.id, r.fix_id, r.at, r.kind, r.by_seat_id, r.check_id
      from jsonb_to_recordset(p_rows) as r (
        id uuid, fix_id uuid, at timestamptz, kind text, by_seat_id uuid, check_id uuid)
     where r.fix_id <> all (v_eff_withheld)
    on conflict do nothing;
    get diagnostics v_n = row_count;
    -- Key (id): an existing event counts only if it is this check's event, or a check-less
    -- (marked_done) event of this site's fix. An event of another check is not counted.
    select count(*) into v_skipped from jsonb_array_elements(p_rows) e
     where (e ->> 'fix_id')::uuid = any (v_eff_withheld);
    if v_n + v_existing + v_skipped <> v_total then
      raise exception '_e2_write_collection_rows: wrote % and withheld % of % fix_events', v_n + v_existing, v_skipped, v_total
        using errcode = 'P0001';
    end if;
    select coalesce(array_agg(r.fix_id), '{}') into v_verified
      from jsonb_to_recordset(p_rows) as r (fix_id uuid, kind text)
     where r.kind = 'verified' and r.fix_id <> all (v_eff_withheld);

  elsif p_collection = 'changes' then
    if exists (select 1 from jsonb_array_elements(p_rows) e
                where (e ->> 'check_id')::uuid is distinct from p_check
                   or (e ->> 'site_id')::uuid is distinct from p_site) then
      raise exception '_e2_write_collection_rows: a change names another check or site than %', p_check
        using errcode = '22023';
    end if;

    -- Re-check the watermark again before writing changes, with the same rule and locking as the
    -- fixes batch: a fix marked done after its own fixes row was flushed, but before its changes
    -- are written, is withheld too. Newly withheld ids are returned and saved to persist_state.
    -- Only fixes in staged 'read' are compared; those fixes are locked in id order so a
    -- concurrent mark_fix_done cannot race this write.
    perform 1 from public.site_fixes f
      where f.id in (
        select (r ->> 'fix_id')::uuid
          from public.persist_chunks c, jsonb_array_elements(c.rows) r
         where c.check_id = p_check and c.collection = 'read'
           and (r ->> 'fix_id')::uuid in (select (e ->> 'fix_id')::uuid from jsonb_array_elements(p_rows) e)
        union
        select (v.row ->> 'fix_id')::uuid
          from (
            select convert_from(
                     string_agg(decode(e.value, 'base64'), ''::bytea order by s.chunk, e.ord),
                     'UTF8')::jsonb as row
              from public.persist_row_slices s
             cross join lateral jsonb_array_elements_text(s.parts) with ordinality as e(value, ord)
             where s.check_id = p_check and s.collection = 'read'
             group by s.row_index
          ) v
         where (v.row ->> 'fix_id')::uuid in (select (e ->> 'fix_id')::uuid from jsonb_array_elements(p_rows) e)
      )
      order by f.id
      for update;

    with batch_ids as (
      select distinct (e ->> 'fix_id')::uuid as fix_id
        from jsonb_array_elements(p_rows) e
    ), read_entries as (
      select (r ->> 'fix_id')::uuid as fix_id, (r ->> 'last_event_id')::uuid as read_last
        from public.persist_chunks c, jsonb_array_elements(c.rows) r
       where c.check_id = p_check and c.collection = 'read'
         and (r ->> 'fix_id')::uuid in (select fix_id from batch_ids)
      union all
      select (v.row ->> 'fix_id')::uuid, (v.row ->> 'last_event_id')::uuid
        from (
          select convert_from(
                   string_agg(decode(e.value, 'base64'), ''::bytea order by s.chunk, e.ord),
                   'UTF8')::jsonb as row
            from public.persist_row_slices s
           cross join lateral jsonb_array_elements_text(s.parts) with ordinality as e(value, ord)
           where s.check_id = p_check and s.collection = 'read'
           group by s.row_index
        ) v
       where (v.row ->> 'fix_id')::uuid in (select fix_id from batch_ids)
    )
    select coalesce(array_agg(distinct x.fix_id), '{}') into v_new_withheld
      from read_entries x
     where x.fix_id <> all (v_eff_withheld)
       and (select e.id from public.fix_events e
             where e.fix_id = x.fix_id and e.check_id is distinct from p_check
             order by e.at desc, e.id desc
             limit 1) is distinct from x.read_last;

    if cardinality(v_new_withheld) > 0 then
      v_eff_withheld := v_eff_withheld || v_new_withheld;
    end if;
    select count(*) into v_existing
      from jsonb_to_recordset(p_rows) as r (
        id uuid, kind text, subject text, "where" text, ua text, fix_id uuid)
     where (r.fix_id is null or r.fix_id <> all (v_eff_withheld))
       and exists (select 1 from public.changes x
                    where x.check_id = p_check
                      and (x.id = r.id
                           or (x.kind = r.kind and x.subject = r.subject and x."where" = r."where"
                               and x.ua is not distinct from r.ua
                               and x.fix_id is not distinct from r.fix_id)));
    insert into public.changes (id, site_id, check_id, previous_check_id, detected_at, kind, severity,
                                subject, summary, "where", pages_affected, ua, grade_deltas, cause,
                                fix_id, notified)
    select r.id, p_site, p_check, r.previous_check_id, r.detected_at, r.kind, r.severity,
           r.subject, r.summary, r."where", r.pages_affected, r.ua, r.grade_deltas, r.cause,
           r.fix_id, r.notified
      from jsonb_to_recordset(p_rows) as r (
        id uuid, previous_check_id uuid, detected_at timestamptz, kind text, severity text,
        subject text, summary text, "where" text, pages_affected integer, ua text,
        grade_deltas jsonb, cause jsonb, fix_id uuid, notified jsonb)
     where r.fix_id is null or r.fix_id <> all (v_eff_withheld)
    on conflict do nothing;
    get diagnostics v_n = row_count;
    -- Key (id), plus changes_idempotency_uq (check_id, kind, subject, where, ua, fix_id). An existing
    -- change counts only if it belongs to this check.
    select count(*) into v_skipped from jsonb_array_elements(p_rows) e
     where (e ->> 'fix_id')::uuid = any (v_eff_withheld);
    if v_n + v_existing + v_skipped <> v_total then
      raise exception '_e2_write_collection_rows: wrote % and withheld % of % changes', v_n + v_existing, v_skipped, v_total
        using errcode = 'P0001';
    end if;

  else
    raise exception '_e2_write_collection_rows: unknown collection %', p_collection
      using errcode = '22023';
  end if;

  return query select (v_n + v_existing)::integer, v_skipped::integer, v_verified, v_new_withheld;
end;
$$;

-- ─── 10. begin_staged_persist: validate manifest, replay gate, partitions, lineages, watermark ───
-- p = {
--   "check_id": uuid,
--   "replay": bool (optional, default false),
--   "pieces": { "<collection>": {"chunks": n, "rows": n} | {"chunks": n, "bytes": n}, ... },
--   "row_slices": { "<collection>": [{"row_index": i, "chunks": n, "bytes": n}, ...], ... } (optional)
-- }

create or replace function public.begin_staged_persist(p jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_id uuid;
  v_replay boolean;
  v_check public.checks%rowtype;
  v_site uuid;
  v_key text;
  v_expect bigint;
  v_n bigint;
  v_bytes bigint;
  v_slice jsonb;
  v_ridx integer;
  v_text text;
  v_check_obj jsonb;
  v_lineages jsonb;
  v_staged jsonb;
  v_usage jsonb;
  v_map_path jsonb;
  v_new record;
  v_grading uuid;
  v_fetching uuid;
  v_withheld uuid[];
  v_row_slices jsonb;
  c_rows constant text[] := array['fixes', 'fix_events', 'changes', 'read'];
  c_text constant text[] := array['check', 'lineages', 'usage_event', 'diff_inputs', 'map_path',
                                  'staged'];
  c_cols constant text[] := array['coverage', 'technical_seo', 'ai_readability', 'structure',
                                  'without_js', 'content', 'signals', 'crawlers', 'stack',
                                  'competitors'];
  c_slice_cols constant text[] := array['access_tests', 'fixes', 'fix_events', 'changes', 'read'];
begin
  if p is null or jsonb_typeof(p) <> 'object'
     or jsonb_typeof(p -> 'check_id') is distinct from 'string'
     or jsonb_typeof(p -> 'pieces') is distinct from 'object'
     or jsonb_typeof(coalesce(p -> 'replay', 'false'::jsonb)) <> 'boolean'
     or jsonb_typeof(coalesce(p -> 'row_slices', '{}'::jsonb)) <> 'object' then
    raise exception 'begin_staged_persist: p is not {check_id, pieces}' using errcode = '22023';
  end if;
  v_id := (p ->> 'check_id')::uuid;
  v_replay := coalesce((p ->> 'replay')::boolean, false);
  v_row_slices := coalesce(p -> 'row_slices', '{}'::jsonb);

  -- Lock site first, then check, to keep lock order consistent across concurrent calls.
  select site_id into v_site from public.checks where id = v_id;
  if not found then
    raise exception 'begin_staged_persist: check % not found', v_id using errcode = 'P0002';
  end if;
  perform 1 from public.sites s where s.id = v_site for update;
  select * into v_check from public.checks where id = v_id for update;

  if v_check.status in ('finished', 'partial') then
    return jsonb_build_object('ready', false, 'written', false,
                              'counts', '{}'::jsonb, 'verified', '[]'::jsonb);
  end if;

  if v_replay then
    if v_check.status <> 'failed' or v_check.failure_reason is distinct from 'persist_failed' then
      return jsonb_build_object('ready', false, 'written', false, 'refused', 'not_persist_failed',
                                'counts', '{}'::jsonb, 'verified', '[]'::jsonb);
    end if;
    if exists (select 1 from public.checks o
                where o.site_id = v_site and o.id <> v_id and o.status = 'running') then
      return jsonb_build_object('ready', false, 'written', false, 'refused', 'site_busy',
                                'counts', '{}'::jsonb, 'verified', '[]'::jsonb);
    end if;
    if exists (select 1 from public.checks o
                where o.site_id = v_site and o.id <> v_id
                  and o.status in ('finished', 'partial')
                  and o.queued_at > v_check.queued_at) then
      return jsonb_build_object('ready', false, 'written', false, 'refused', 'newer_result',
                                'counts', '{}'::jsonb, 'verified', '[]'::jsonb);
    end if;
  elsif v_check.status <> 'running' then
    raise exception 'begin_staged_persist: check % is %, not running', v_id, v_check.status
      using errcode = '55000';
  end if;

  -- Validate staged pieces metadata (no base64 decode: uses stored byte_length).
  if exists (select 1 from public.persist_chunks c
              where c.check_id = v_id
                and c.collection not in ('page_results', 'link_edges', 'access_tests')
                and not (p -> 'pieces') ? c.collection) then
    raise exception 'begin_staged_persist: a staged piece of check % is not named in pieces', v_id
      using errcode = '22023';
  end if;
  for v_key in select jsonb_object_keys(p -> 'pieces') loop
    if not (v_key = any (c_rows) or v_key = any (c_text)
            or (v_key like 'check.%' and substr(v_key, 7) = any (c_cols))) then
      raise exception 'begin_staged_persist: pieces.% is not a staged collection', v_key
        using errcode = '22023';
    end if;
    v_expect := (p -> 'pieces' -> v_key ->> 'chunks')::bigint;
    if v_expect is null or v_expect < 1 then
      raise exception 'begin_staged_persist: pieces.%.chunks is not a positive number', v_key
        using errcode = '22023';
    end if;
    if (select count(*) <> v_expect or min(c.chunk) <> 0 or max(c.chunk) <> v_expect - 1
          from public.persist_chunks c where c.check_id = v_id and c.collection = v_key) then
      raise exception 'begin_staged_persist: the staged % are not chunks 0 to %', v_key, v_expect - 1
        using errcode = '22023';
    end if;
    if v_key = any (c_rows) then
      select coalesce(sum(jsonb_array_length(c.rows)), 0) into v_n
        from public.persist_chunks c where c.check_id = v_id and c.collection = v_key;
      if v_n is distinct from (p -> 'pieces' -> v_key ->> 'rows')::bigint then
        raise exception 'begin_staged_persist: % staged rows of %, not %', v_n, v_key,
          p -> 'pieces' -> v_key ->> 'rows' using errcode = '22023';
      end if;
    else
      select coalesce(sum(c.byte_length), 0) into v_bytes
        from public.persist_chunks c where c.check_id = v_id and c.collection = v_key;
      if v_bytes is distinct from (p -> 'pieces' -> v_key ->> 'bytes')::bigint then
        raise exception 'begin_staged_persist: % staged bytes of %, not %', v_bytes, v_key,
          p -> 'pieces' -> v_key ->> 'bytes' using errcode = '22023';
      end if;
    end if;
  end loop;
  foreach v_key in array c_text loop
    if not (p -> 'pieces') ? v_key then
      raise exception 'begin_staged_persist: pieces.% is missing', v_key using errcode = '22023';
    end if;
  end loop;

  -- Validate staged row_slices metadata (no base64 decode: uses stored byte_length).
  for v_key in select jsonb_object_keys(v_row_slices) loop
    if not (v_key = any (c_slice_cols)) or jsonb_typeof(v_row_slices -> v_key) <> 'array' then
      raise exception 'begin_staged_persist: row_slices.% is invalid', v_key using errcode = '22023';
    end if;
    for v_slice in select value from jsonb_array_elements(v_row_slices -> v_key) loop
      v_ridx := (v_slice ->> 'row_index')::integer;
      v_expect := (v_slice ->> 'chunks')::bigint;
      if v_ridx is null or v_expect is null or v_expect < 1 then
        raise exception 'begin_staged_persist: row_slices.% entry is invalid', v_key using errcode = '22023';
      end if;
      if (select count(*) <> v_expect or min(s.chunk) <> 0 or max(s.chunk) <> v_expect - 1
            from public.persist_row_slices s
           where s.check_id = v_id and s.collection = v_key and s.row_index = v_ridx) then
        raise exception 'begin_staged_persist: row_slices.%[%] are not chunks 0 to %',
          v_key, v_ridx, v_expect - 1 using errcode = '22023';
      end if;
      select coalesce(sum(s.byte_length), 0) into v_bytes
        from public.persist_row_slices s
       where s.check_id = v_id and s.collection = v_key and s.row_index = v_ridx;
      if v_bytes is distinct from (v_slice ->> 'bytes')::bigint then
        raise exception 'begin_staged_persist: % staged bytes of %[%], not %',
          v_bytes, v_key, v_ridx, v_slice ->> 'bytes' using errcode = '22023';
      end if;
    end loop;
  end loop;
  if exists (
    select 1 from public.persist_row_slices s
     where s.check_id = v_id
       and not exists (
         select 1
           from jsonb_array_elements(coalesce(v_row_slices -> s.collection, '[]'::jsonb)) e
          where (e ->> 'row_index')::integer = s.row_index)
  ) then
    raise exception 'begin_staged_persist: an unnamed row_slice is staged for check %', v_id
      using errcode = '22023';
  end if;

  -- Reassemble ONLY the small metadata text collections (check, lineages, staged, usage_event, map_path).
  select convert_from(string_agg(decode(e.value, 'base64'), ''::bytea order by c.chunk, e.ord), 'UTF8')
    into v_text
    from public.persist_chunks c
   cross join lateral jsonb_array_elements_text(c.rows) with ordinality as e(value, ord)
   where c.check_id = v_id and c.collection = 'check';
  begin v_check_obj := v_text::jsonb; exception when others then
    raise exception 'begin_staged_persist: staged check is not JSON' using errcode = '22023';
  end;

  select convert_from(string_agg(decode(e.value, 'base64'), ''::bytea order by c.chunk, e.ord), 'UTF8')
    into v_text
    from public.persist_chunks c
   cross join lateral jsonb_array_elements_text(c.rows) with ordinality as e(value, ord)
   where c.check_id = v_id and c.collection = 'lineages';
  begin v_lineages := v_text::jsonb; exception when others then
    raise exception 'begin_staged_persist: staged lineages is not JSON' using errcode = '22023';
  end;

  select convert_from(string_agg(decode(e.value, 'base64'), ''::bytea order by c.chunk, e.ord), 'UTF8')
    into v_text
    from public.persist_chunks c
   cross join lateral jsonb_array_elements_text(c.rows) with ordinality as e(value, ord)
   where c.check_id = v_id and c.collection = 'staged';
  begin v_staged := v_text::jsonb; exception when others then
    raise exception 'begin_staged_persist: staged manifest is not JSON' using errcode = '22023';
  end;

  select convert_from(string_agg(decode(e.value, 'base64'), ''::bytea order by c.chunk, e.ord), 'UTF8')
    into v_text
    from public.persist_chunks c
   cross join lateral jsonb_array_elements_text(c.rows) with ordinality as e(value, ord)
   where c.check_id = v_id and c.collection = 'usage_event';
  begin v_usage := v_text::jsonb; exception when others then
    raise exception 'begin_staged_persist: staged usage_event is not JSON' using errcode = '22023';
  end;

  select convert_from(string_agg(decode(e.value, 'base64'), ''::bytea order by c.chunk, e.ord), 'UTF8')
    into v_text
    from public.persist_chunks c
   cross join lateral jsonb_array_elements_text(c.rows) with ordinality as e(value, ord)
   where c.check_id = v_id and c.collection = 'map_path';
  begin v_map_path := v_text::jsonb; exception when others then
    raise exception 'begin_staged_persist: staged map_path is not JSON' using errcode = '22023';
  end;

  if jsonb_typeof(v_check_obj) is distinct from 'object'
     or (v_check_obj ->> 'id')::uuid is distinct from v_id
     or jsonb_typeof(v_lineages -> 'grading') is distinct from 'object'
     or jsonb_typeof(v_lineages -> 'fetching') is distinct from 'object'
     or jsonb_typeof(v_usage) not in ('object', 'null')
     or jsonb_typeof(v_map_path) not in ('string', 'null')
     or (jsonb_typeof(v_usage) = 'object' and (v_usage ->> 'check_id')::uuid is distinct from v_id) then
    raise exception 'begin_staged_persist: staged metadata for check % is invalid', v_id
      using errcode = '22023';
  end if;

  select * into v_new from jsonb_to_record(v_check_obj) as x (
    site_id uuid, status text, trigger text, grade_version text,
    queued_at timestamptz, started_at timestamptz);
  if v_new.site_id is distinct from v_check.site_id
     or v_new.trigger is distinct from v_check.trigger
     or v_new.grade_version is distinct from v_check.grade_version
     or v_new.queued_at is distinct from v_check.queued_at
     or v_new.started_at is distinct from v_check.started_at then
    raise exception 'begin_staged_persist: check % identity mismatch', v_id using errcode = '22023';
  end if;
  if v_new.status is null or v_new.status not in ('finished', 'partial') then
    raise exception 'begin_staged_persist: a built check is finished or partial, not %', v_new.status
      using errcode = '22023';
  end if;

  -- Validate legacy staged collections (page_results, link_edges, access_tests).
  foreach v_key in array array['page_results', 'link_edges', 'access_tests'] loop
    if jsonb_typeof(v_staged -> v_key -> 'chunks') is distinct from 'number'
       or jsonb_typeof(v_staged -> v_key -> 'rows') is distinct from 'number' then
      raise exception 'begin_staged_persist: staged.% is not {chunks, rows}', v_key using errcode = '22023';
    end if;
    if (select count(*) filter (where c.chunk < (v_staged -> v_key ->> 'chunks')::integer)
                 is distinct from (v_staged -> v_key ->> 'chunks')::bigint
               or count(*) filter (where c.chunk >= (v_staged -> v_key ->> 'chunks')::integer) > 0
          from public.persist_chunks c where c.check_id = v_id and c.collection = v_key) then
      raise exception 'begin_staged_persist: the staged % are not chunks 0 to %', v_key,
        (v_staged -> v_key ->> 'chunks')::integer - 1 using errcode = '22023';
    end if;
    select coalesce(sum(jsonb_array_length(c.rows)), 0)
         + coalesce((select count(distinct s.row_index)
                       from public.persist_row_slices s
                      where s.check_id = v_id and s.collection = v_key), 0)
      into v_n
      from public.persist_chunks c where c.check_id = v_id and c.collection = v_key;
    if v_n <> (v_staged -> v_key ->> 'rows')::bigint then
      raise exception 'begin_staged_persist: % staged rows of %, not %', v_n, v_key,
        v_staged -> v_key ->> 'rows' using errcode = '22023';
    end if;
  end loop;

  -- Check that no check.<col> is duplicated inside check_obj.
  foreach v_key in array c_cols loop
    if (p -> 'pieces') ? ('check.' || v_key) and v_check_obj ? v_key then
      raise exception 'begin_staged_persist: check.% is staged twice', v_key using errcode = '22023';
    end if;
  end loop;

  -- Replay transition: back to running, protected by checks_one_running_per_site.
  if v_replay then
    begin
      update public.checks
         set status = 'running',
             persist_replay = true,
             failure_reason = null,
             finished_at = null,
             progress = '{}'::jsonb,
             heartbeat_at = now()
       where id = v_id;
    exception when unique_violation then
      return jsonb_build_object('ready', false, 'written', false, 'refused', 'site_busy',
                                'counts', '{}'::jsonb, 'verified', '[]'::jsonb);
    end;
  end if;

  -- Partitions and lineages.
  perform public.v2_premake_month_partitions(v_check.check_month, v_check.check_month);

  insert into public.measurement_lineages (id, engine_sha, detector_ruleset_version,
                                           crawler_registry_version, worker_release,
                                           population_version, created_at)
  select (l ->> 'id')::uuid, l ->> 'engine_sha', l ->> 'detector_ruleset_version',
         l ->> 'crawler_registry_version', l ->> 'worker_release', l ->> 'population_version',
         (l ->> 'created_at')::timestamptz
    from jsonb_array_elements(jsonb_build_array(v_lineages -> 'grading',
                                                v_lineages -> 'fetching')) l
  on conflict (engine_sha, detector_ruleset_version, crawler_registry_version, worker_release,
               population_version) do nothing;

  select m.id into strict v_grading
    from public.measurement_lineages m, jsonb_extract_path(v_lineages, 'grading') l
   where m.engine_sha = l ->> 'engine_sha'
     and m.detector_ruleset_version = l ->> 'detector_ruleset_version'
     and m.crawler_registry_version = l ->> 'crawler_registry_version'
     and m.worker_release is not distinct from l ->> 'worker_release'
     and m.population_version is not distinct from l ->> 'population_version';

  select m.id into strict v_fetching
    from public.measurement_lineages m, jsonb_extract_path(v_lineages, 'fetching') l
   where m.engine_sha = l ->> 'engine_sha'
     and m.detector_ruleset_version = l ->> 'detector_ruleset_version'
     and m.crawler_registry_version = l ->> 'crawler_registry_version'
     and m.worker_release is not distinct from l ->> 'worker_release'
     and m.population_version is not distinct from l ->> 'population_version';

  -- Initial fix watermark from staged 'read' (normal chunks + any row_slices).
  perform 1 from public.site_fixes f
    where f.id in (
      select (r ->> 'fix_id')::uuid
        from public.persist_chunks c, jsonb_array_elements(c.rows) r
       where c.check_id = v_id and c.collection = 'read'
      union
      select (v.row ->> 'fix_id')::uuid
        from (
          select convert_from(
                   string_agg(decode(e.value, 'base64'), ''::bytea order by s.chunk, e.ord),
                   'UTF8')::jsonb as row
            from public.persist_row_slices s
           cross join lateral jsonb_array_elements_text(s.parts) with ordinality as e(value, ord)
           where s.check_id = v_id and s.collection = 'read'
           group by s.row_index
        ) v
    )
    order by f.id
    for update;

  with read_entries as (
    select (r ->> 'fix_id')::uuid as fix_id, (r ->> 'last_event_id')::uuid as read_last
      from public.persist_chunks c, jsonb_array_elements(c.rows) r
     where c.check_id = v_id and c.collection = 'read'
    union all
    select (v.row ->> 'fix_id')::uuid, (v.row ->> 'last_event_id')::uuid
      from (
        select convert_from(
                 string_agg(decode(e.value, 'base64'), ''::bytea order by s.chunk, e.ord),
                 'UTF8')::jsonb as row
          from public.persist_row_slices s
         cross join lateral jsonb_array_elements_text(s.parts) with ordinality as e(value, ord)
         where s.check_id = v_id and s.collection = 'read'
         group by s.row_index
      ) v
  )
  select coalesce(array_agg(distinct x.fix_id), '{}') into v_withheld
    from read_entries x
   where (select e.id from public.fix_events e
           where e.fix_id = x.fix_id and e.check_id is distinct from v_id
           order by e.at desc, e.id desc
           limit 1) is distinct from x.read_last;

  insert into public.persist_state (check_id, grading_lineage_id, fetching_lineage_id,
                                    withheld_fix_ids, started_at)
  values (v_id, v_grading, v_fetching, v_withheld, now())
  on conflict (check_id) do update
     set grading_lineage_id = excluded.grading_lineage_id,
         fetching_lineage_id = excluded.fetching_lineage_id,
         withheld_fix_ids = excluded.withheld_fix_ids,
         started_at = now();

  return jsonb_build_object('ready', true, 'written', false);
end;
$$;

-- ─── 11. flush_check_chunk: write ONE staged row chunk idempotently ──────────────────────────────

create or replace function public.flush_check_chunk(p_check uuid, p_collection text, p_chunk integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_check public.checks%rowtype;
  v_state public.persist_state%rowtype;
  v_chunk public.persist_chunks%rowtype;
  v_res record;
begin
  if p_collection is null
     or p_collection not in ('page_results', 'link_edges', 'access_tests',
                             'fixes', 'fix_events', 'changes')
     or p_chunk is null or p_chunk < 0 then
    raise exception 'flush_check_chunk: invalid collection or chunk' using errcode = '22023';
  end if;

  select * into v_check from public.checks where id = p_check for share;
  if not found then
    raise exception 'flush_check_chunk: check % not found', p_check using errcode = 'P0002';
  end if;
  if v_check.status in ('finished', 'partial') then
    return jsonb_build_object('flushed', false, 'already_finished', true);
  end if;
  if v_check.status <> 'running' then
    raise exception 'flush_check_chunk: check % is %, not running', p_check, v_check.status
      using errcode = '55000';
  end if;

  -- fixes, fix_events and changes may add to withheld_fix_ids, so they lock persist_state for update.
  if p_collection in ('fixes', 'fix_events', 'changes') then
    select * into v_state from public.persist_state where check_id = p_check for update;
  else
    select * into v_state from public.persist_state where check_id = p_check for share;
  end if;
  if not found then
    raise exception 'flush_check_chunk: begin_staged_persist has not run for check %', p_check
      using errcode = '55000';
  end if;

  select * into v_chunk from public.persist_chunks
   where check_id = p_check and collection = p_collection and chunk = p_chunk
   for update;
  if not found then
    raise exception 'flush_check_chunk: chunk % of % not found for check %', p_chunk, p_collection, p_check
      using errcode = 'P0002';
  end if;
  if v_chunk.flushed then
    return jsonb_build_object('flushed', true, 'skipped', true,
                              'written', v_chunk.written_count, 'withheld', v_chunk.withheld_count);
  end if;

  -- The save is now many statements, not one transaction. Fixes carry the watermark decision that
  -- fix_events and changes depend on (withheld fixes), so every fixes piece must be flushed before
  -- any fix_events or changes piece.
  if p_collection in ('fix_events', 'changes')
     and (exists (select 1 from public.persist_chunks c
                   where c.check_id = p_check and c.collection = 'fixes' and not c.flushed)
          or exists (select 1 from public.persist_row_slices s
                      where s.check_id = p_check and s.collection = 'fixes' and not s.flushed)) then
    raise exception 'flush_check_chunk: fixes must be flushed before % for check %', p_collection, p_check
      using errcode = '55000';
  end if;

  select * into v_res
    from public._e2_write_collection_rows(
      p_check, v_check.site_id, v_check.check_month, v_state.fetching_lineage_id,
      p_collection, v_chunk.rows, v_state.withheld_fix_ids);

  if cardinality(v_res.new_withheld) > 0 then
    update public.persist_state
       set withheld_fix_ids = withheld_fix_ids || v_res.new_withheld
     where check_id = p_check;
  end if;

  update public.persist_chunks
     set flushed = true,
         written_count = v_res.written,
         withheld_count = v_res.withheld,
         verified_fix_ids = v_res.verified_fix_ids
   where check_id = p_check and collection = p_collection and chunk = p_chunk;

  return jsonb_build_object('flushed', true, 'skipped', false,
                            'written', v_res.written, 'withheld', v_res.withheld);
end;
$$;

-- ─── 12. flush_check_row_slice: reassemble and write ONE oversized row idempotently ──────────────

create or replace function public.flush_check_row_slice(p_check uuid, p_collection text,
                                                        p_row_index integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_check public.checks%rowtype;
  v_state public.persist_state%rowtype;
  v_first public.persist_row_slices%rowtype;
  v_text text;
  v_row jsonb;
  v_res record;
begin
  if p_collection is null
     or p_collection not in ('access_tests', 'fixes', 'fix_events', 'changes')
     or p_row_index is null or p_row_index < 0 then
    raise exception 'flush_check_row_slice: invalid collection or row_index' using errcode = '22023';
  end if;

  select * into v_check from public.checks where id = p_check for share;
  if not found then
    raise exception 'flush_check_row_slice: check % not found', p_check using errcode = 'P0002';
  end if;
  if v_check.status in ('finished', 'partial') then
    return jsonb_build_object('flushed', false, 'already_finished', true);
  end if;
  if v_check.status <> 'running' then
    raise exception 'flush_check_row_slice: check % is %, not running', p_check, v_check.status
      using errcode = '55000';
  end if;

  -- fixes, fix_events and changes may add to withheld_fix_ids, so they lock persist_state for update.
  if p_collection in ('fixes', 'fix_events', 'changes') then
    select * into v_state from public.persist_state where check_id = p_check for update;
  else
    select * into v_state from public.persist_state where check_id = p_check for share;
  end if;
  if not found then
    raise exception 'flush_check_row_slice: begin_staged_persist has not run for check %', p_check
      using errcode = '55000';
  end if;

  perform 1 from public.persist_row_slices
   where check_id = p_check and collection = p_collection and row_index = p_row_index
   order by chunk
   for update;

  select * into v_first from public.persist_row_slices
   where check_id = p_check and collection = p_collection and row_index = p_row_index and chunk = 0;
  if not found then
    raise exception 'flush_check_row_slice: row_slice %[%] not found for check %',
      p_collection, p_row_index, p_check using errcode = 'P0002';
  end if;
  if v_first.flushed then
    return jsonb_build_object('flushed', true, 'skipped', true,
                              'written', v_first.written_count, 'withheld', v_first.withheld_count);
  end if;

  -- Same order rule as flush_check_chunk: fixes before fix_events and changes.
  if p_collection in ('fix_events', 'changes')
     and (exists (select 1 from public.persist_chunks c
                   where c.check_id = p_check and c.collection = 'fixes' and not c.flushed)
          or exists (select 1 from public.persist_row_slices s
                      where s.check_id = p_check and s.collection = 'fixes' and not s.flushed)) then
    raise exception 'flush_check_row_slice: fixes must be flushed before % for check %', p_collection, p_check
      using errcode = '55000';
  end if;

  select convert_from(string_agg(decode(e.value, 'base64'), ''::bytea order by s.chunk, e.ord), 'UTF8')
    into v_text
    from public.persist_row_slices s
   cross join lateral jsonb_array_elements_text(s.parts) with ordinality as e(value, ord)
   where s.check_id = p_check and s.collection = p_collection and s.row_index = p_row_index;
  begin
    v_row := v_text::jsonb;
  exception when others then
    raise exception 'flush_check_row_slice: %[%] slices are not valid JSON', p_collection, p_row_index
      using errcode = '22023';
  end;
  if jsonb_typeof(v_row) is distinct from 'object' then
    raise exception 'flush_check_row_slice: %[%] is not a JSON object', p_collection, p_row_index
      using errcode = '22023';
  end if;

  select * into v_res
    from public._e2_write_collection_rows(
      p_check, v_check.site_id, v_check.check_month, v_state.fetching_lineage_id,
      p_collection, jsonb_build_array(v_row), v_state.withheld_fix_ids);

  if cardinality(v_res.new_withheld) > 0 then
    update public.persist_state
       set withheld_fix_ids = withheld_fix_ids || v_res.new_withheld
     where check_id = p_check;
  end if;

  update public.persist_row_slices
     set flushed = true,
         written_count = case when chunk = 0 then v_res.written else 0 end,
         withheld_count = case when chunk = 0 then v_res.withheld else 0 end,
         verified_fix_ids = case when chunk = 0 then v_res.verified_fix_ids else '{}'::uuid[] end
   where check_id = p_check and collection = p_collection and row_index = p_row_index;

  return jsonb_build_object('flushed', true, 'skipped', false,
                            'written', v_res.written, 'withheld', v_res.withheld);
end;
$$;

-- ─── 13. flush_check_column: reassemble and write ONE large checks JSONB column ──────────────────

create or replace function public.flush_check_column(p_check uuid, p_column text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_check public.checks%rowtype;
  v_collection text;
  v_first public.persist_chunks%rowtype;
  v_text text;
  v_value jsonb;
begin
  if p_column is null
     or p_column not in ('diff_inputs', 'structure', 'without_js', 'content',
                         'signals', 'crawlers', 'stack', 'competitors') then
    raise exception 'flush_check_column: invalid column %', p_column using errcode = '22023';
  end if;

  select * into v_check from public.checks where id = p_check for share;
  if not found then
    raise exception 'flush_check_column: check % not found', p_check using errcode = 'P0002';
  end if;
  if v_check.status in ('finished', 'partial') then
    return jsonb_build_object('flushed', false, 'already_finished', true);
  end if;
  if v_check.status <> 'running' then
    raise exception 'flush_check_column: check % is %, not running', p_check, v_check.status
      using errcode = '55000';
  end if;

  if not exists (select 1 from public.persist_state where check_id = p_check) then
    raise exception 'flush_check_column: begin_staged_persist has not run for check %', p_check
      using errcode = '55000';
  end if;

  v_collection := case when p_column = 'diff_inputs' then 'diff_inputs' else 'check.' || p_column end;

  perform 1 from public.persist_chunks
   where check_id = p_check and collection = v_collection
   order by chunk
   for update;

  select * into v_first from public.persist_chunks
   where check_id = p_check and collection = v_collection and chunk = 0;
  if not found then
    raise exception 'flush_check_column: staged % not found for check %', v_collection, p_check
      using errcode = 'P0002';
  end if;
  if v_first.flushed then
    return jsonb_build_object('flushed', true, 'skipped', true);
  end if;

  select convert_from(string_agg(decode(e.value, 'base64'), ''::bytea order by c.chunk, e.ord), 'UTF8')
    into v_text
    from public.persist_chunks c
   cross join lateral jsonb_array_elements_text(c.rows) with ordinality as e(value, ord)
   where c.check_id = p_check and c.collection = v_collection;
  begin
    v_value := v_text::jsonb;
  exception when others then
    raise exception 'flush_check_column: staged % is not valid JSON', v_collection using errcode = '22023';
  end;

  if p_column = 'diff_inputs' then
    if jsonb_typeof(v_value) is distinct from 'object' then
      raise exception 'flush_check_column: diff_inputs must be a JSON object' using errcode = '22023';
    end if;
    update public.checks set diff_inputs = v_value where id = p_check;
  else
    -- Contract nulls arrive as JSON null, which jsonb_to_record reads as SQL null.
    if jsonb_typeof(v_value) = 'null' then
      v_value := null;
    end if;
    if p_column = 'structure' then
      update public.checks set structure = v_value where id = p_check;
    elsif p_column = 'without_js' then
      update public.checks set without_js = v_value where id = p_check;
    elsif p_column = 'content' then
      update public.checks set content = v_value where id = p_check;
    elsif p_column = 'signals' then
      update public.checks set signals = v_value where id = p_check;
    elsif p_column = 'crawlers' then
      update public.checks set crawlers = v_value where id = p_check;
    elsif p_column = 'stack' then
      update public.checks set stack = v_value where id = p_check;
    elsif p_column = 'competitors' then
      update public.checks set competitors = v_value where id = p_check;
    end if;
  end if;

  update public.persist_chunks
     set flushed = true
   where check_id = p_check and collection = v_collection;

  return jsonb_build_object('flushed', true, 'skipped', false);
end;
$$;

-- ─── 14. finish_staged_check: small final call that marks the check finished ─────────────────────
-- p = {"check_id": uuid}

create or replace function public.finish_staged_check(p jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_id uuid;
  v_check public.checks%rowtype;
  v_state public.persist_state%rowtype;
  v_text text;
  v_check_obj jsonb;
  v_usage jsonb;
  v_map_path jsonb;
  v_col text;
  v_val jsonb;
  v_new record;
  v_account uuid;
  v_n bigint := 0;
  v_usage_skipped integer := 0;
  v_counts jsonb := '{}'::jsonb;
  v_verified jsonb;
  v_w bigint;
  v_h bigint;
  c_final_cols constant text[] := array['coverage', 'technical_seo', 'ai_readability'];
begin
  if p is null or jsonb_typeof(p) <> 'object'
     or jsonb_typeof(p -> 'check_id') is distinct from 'string' then
    raise exception 'finish_staged_check: p is not {check_id}' using errcode = '22023';
  end if;
  v_id := (p ->> 'check_id')::uuid;

  select * into v_check from public.checks where id = v_id for update;
  if not found then
    raise exception 'finish_staged_check: check % not found', v_id using errcode = 'P0002';
  end if;
  if v_check.status in ('finished', 'partial') then
    return jsonb_build_object('written', false, 'counts', '{}'::jsonb, 'verified', '[]'::jsonb);
  end if;
  if v_check.status <> 'running' then
    raise exception 'finish_staged_check: check % is %, not running', v_id, v_check.status
      using errcode = '55000';
  end if;

  select * into v_state from public.persist_state where check_id = v_id for update;
  if not found then
    raise exception 'finish_staged_check: begin_staged_persist has not run for check %', v_id
      using errcode = '55000';
  end if;

  -- Every flushable chunk and row slice must already be flushed.
  if exists (
    select 1 from public.persist_chunks c
     where c.check_id = v_id
       and c.collection in ('page_results', 'link_edges', 'access_tests',
                            'fixes', 'fix_events', 'changes', 'diff_inputs',
                            'check.structure', 'check.without_js', 'check.content',
                            'check.signals', 'check.crawlers', 'check.stack', 'check.competitors')
       and not c.flushed
  ) or exists (
    select 1 from public.persist_row_slices s
     where s.check_id = v_id
       and s.collection in ('access_tests', 'fixes', 'fix_events', 'changes')
       and not s.flushed
  ) then
    raise exception 'finish_staged_check: unflushed staged pieces remain for check %', v_id
      using errcode = '22023';
  end if;

  -- Reassemble small remaining collections: check, coverage, technical_seo, ai_readability,
  -- usage_event, map_path.
  select convert_from(string_agg(decode(e.value, 'base64'), ''::bytea order by c.chunk, e.ord), 'UTF8')
    into v_text
    from public.persist_chunks c
   cross join lateral jsonb_array_elements_text(c.rows) with ordinality as e(value, ord)
   where c.check_id = v_id and c.collection = 'check';
  v_check_obj := v_text::jsonb;

  foreach v_col in array c_final_cols loop
    if exists (select 1 from public.persist_chunks c
                where c.check_id = v_id and c.collection = 'check.' || v_col) then
      select convert_from(string_agg(decode(e.value, 'base64'), ''::bytea order by c.chunk, e.ord), 'UTF8')
        into v_text
        from public.persist_chunks c
       cross join lateral jsonb_array_elements_text(c.rows) with ordinality as e(value, ord)
       where c.check_id = v_id and c.collection = 'check.' || v_col;
      begin v_val := v_text::jsonb; exception when others then
        raise exception 'finish_staged_check: check.% is not valid JSON', v_col using errcode = '22023';
      end;
      v_check_obj := v_check_obj || jsonb_build_object(v_col, v_val);
    end if;
  end loop;

  select convert_from(string_agg(decode(e.value, 'base64'), ''::bytea order by c.chunk, e.ord), 'UTF8')
    into v_text
    from public.persist_chunks c
   cross join lateral jsonb_array_elements_text(c.rows) with ordinality as e(value, ord)
   where c.check_id = v_id and c.collection = 'usage_event';
  v_usage := v_text::jsonb;

  select convert_from(string_agg(decode(e.value, 'base64'), ''::bytea order by c.chunk, e.ord), 'UTF8')
    into v_text
    from public.persist_chunks c
   cross join lateral jsonb_array_elements_text(c.rows) with ordinality as e(value, ord)
   where c.check_id = v_id and c.collection = 'map_path';
  v_map_path := v_text::jsonb;

  -- Sum exact counts from flushed chunks + row_slices.
  foreach v_col in array array['page_results', 'link_edges', 'access_tests'] loop
    select coalesce((select sum(c.written_count) from public.persist_chunks c
                      where c.check_id = v_id and c.collection = v_col), 0)
         + coalesce((select sum(s.written_count) from public.persist_row_slices s
                      where s.check_id = v_id and s.collection = v_col and s.chunk = 0), 0)
      into v_w;
    v_counts := v_counts || jsonb_build_object(v_col, v_w);
  end loop;

  foreach v_col in array array['fixes', 'fix_events', 'changes'] loop
    select coalesce((select sum(c.written_count) from public.persist_chunks c
                      where c.check_id = v_id and c.collection = v_col), 0)
         + coalesce((select sum(s.written_count) from public.persist_row_slices s
                      where s.check_id = v_id and s.collection = v_col and s.chunk = 0), 0),
           coalesce((select sum(c.withheld_count) from public.persist_chunks c
                      where c.check_id = v_id and c.collection = v_col), 0)
         + coalesce((select sum(s.withheld_count) from public.persist_row_slices s
                      where s.check_id = v_id and s.collection = v_col and s.chunk = 0), 0)
      into v_w, v_h;
    v_counts := v_counts || jsonb_build_object(v_col, v_w, v_col || '_withheld', v_h);
  end loop;

  -- fixes_withheld counts every staged fix of this check that ended up withheld, including a fix
  -- marked done only after its own fixes row was flushed (found by the re-check before fix_events or
  -- changes). Such a fix's row was already written, so it is also taken back out of the fixes count:
  -- fixes then counts the fixes rows this check's result stands behind, as before.
  with staged_fixes as (
    select (e ->> 'id')::uuid as fix_id
      from public.persist_chunks c, jsonb_array_elements(c.rows) e
     where c.check_id = v_id and c.collection = 'fixes'
    union
    select (v.row ->> 'id')::uuid
      from (
        select convert_from(
                 string_agg(decode(e.value, 'base64'), ''::bytea order by s.chunk, e.ord),
                 'UTF8')::jsonb as row
          from public.persist_row_slices s
         cross join lateral jsonb_array_elements_text(s.parts) with ordinality as e(value, ord)
         where s.check_id = v_id and s.collection = 'fixes'
         group by s.row_index
      ) v
  )
  select count(distinct x.fix_id) into v_h
    from staged_fixes x
   where x.fix_id = any (v_state.withheld_fix_ids);
  v_counts := v_counts || jsonb_build_object(
    'fixes', greatest(((v_counts ->> 'fixes')::bigint)
                      - (v_h - (v_counts ->> 'fixes_withheld')::bigint), 0),
    'fixes_withheld', v_h);

  -- Verified list, identical to persist_built_check.
  with ver_ids as (
    select unnest(c.verified_fix_ids) as fix_id
      from public.persist_chunks c
     where c.check_id = v_id and c.collection = 'fix_events'
    union all
    select unnest(s.verified_fix_ids) as fix_id
      from public.persist_row_slices s
     where s.check_id = v_id and s.collection = 'fix_events' and s.chunk = 0
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'fix_id', f.id, 'type', f.type,
           'checks_to_close', 1 + (select count(*) from public.checks c, public.checks first
                                    where first.id = f.first_seen_check_id
                                      and c.site_id = v_check.site_id
                                      and c.id <> v_id
                                      and c.status in ('finished', 'partial')
                                      and c.queued_at > first.queued_at))
           order by f.id), '[]'::jsonb)
    into v_verified
    from ver_ids v
    join public.site_fixes f on f.id = v.fix_id
   where v.fix_id <> all (v_state.withheld_fix_ids);

  -- Usage event, identical to persist_built_check.
  v_n := 0;
  if jsonb_typeof(v_usage) = 'object' then
    select s.account_id into v_account from public.sites s where s.id = v_check.site_id for share;
    if v_account is not distinct from (v_usage ->> 'account_id')::uuid then
      insert into public.usage_events (id, account_id, kind, check_id, report_id, result, billable,
                                       compute_seconds, request_count, occurred_at, idempotency_key)
      select r.id, r.account_id, r.kind, v_id, r.report_id, r.result, r.billable,
             r.compute_seconds, r.request_count, r.occurred_at, 'usage:' || v_id::text
        from jsonb_to_record(v_usage) as r (
          id uuid, account_id uuid, kind text, report_id uuid, result text, billable boolean,
          compute_seconds double precision, request_count integer, occurred_at timestamptz);
      get diagnostics v_n = row_count;
    else
      v_usage_skipped := 1;
    end if;
  end if;
  v_counts := v_counts || jsonb_build_object('usage_events', v_n, 'usage_events_skipped', v_usage_skipped);

  -- Final update on checks. Columns already flushed via flush_check_column keep their values;
  -- any small column left inside check_obj is applied here.
  select * into v_new from jsonb_to_record(v_check_obj) as x (
    previous_check_id uuid, status text, finished_at timestamptz, tested_at timestamptz,
    coverage jsonb, technical_seo jsonb, ai_readability jsonb, structure jsonb, without_js jsonb,
    content jsonb, signals jsonb, crawlers jsonb, stack jsonb, competitors jsonb);

  update public.checks
     set status = v_new.status,
         previous_check_id = v_new.previous_check_id,
         finished_at = v_new.finished_at,
         tested_at = v_new.tested_at,
         coverage = v_new.coverage,
         technical_seo = v_new.technical_seo,
         ai_readability = v_new.ai_readability,
         structure = case when v_check_obj ? 'structure' then v_new.structure else structure end,
         without_js = case when v_check_obj ? 'without_js' then v_new.without_js else without_js end,
         content = case when v_check_obj ? 'content' then v_new.content else content end,
         signals = case when v_check_obj ? 'signals' then v_new.signals else signals end,
         crawlers = case when v_check_obj ? 'crawlers' then v_new.crawlers else crawlers end,
         stack = case when v_check_obj ? 'stack' then v_new.stack else stack end,
         competitors = case when v_check_obj ? 'competitors' then v_new.competitors else competitors end,
         progress = null,
         lineage_id = v_state.grading_lineage_id,
         map_path = case when jsonb_typeof(v_map_path) = 'string' then v_map_path #>> '{}' else null end,
         persist_replay = false,
         heartbeat_at = now()
   where id = v_id;

  delete from public.persist_chunks where check_id = v_id;
  delete from public.persist_row_slices where check_id = v_id;
  delete from public.persist_state where check_id = v_id;

  return jsonb_build_object('written', true, 'counts', v_counts, 'verified', v_verified);
end;
$$;

-- ─── Ownership and grants ─────────────────────────────────────────────────────────────────────────

alter function public.stage_check_text(uuid, text, integer, jsonb) owner to postgres;
alter function public.stage_check_row_slice(uuid, text, integer, integer, jsonb) owner to postgres;
alter function public.clear_staged_check(uuid) owner to postgres;
alter function public._e2_write_collection_rows(uuid, uuid, date, uuid, text, jsonb, uuid[]) owner to postgres;
alter function public.begin_staged_persist(jsonb) owner to postgres;
alter function public.flush_check_chunk(uuid, text, integer) owner to postgres;
alter function public.flush_check_row_slice(uuid, text, integer) owner to postgres;
alter function public.flush_check_column(uuid, text) owner to postgres;
alter function public.finish_staged_check(jsonb) owner to postgres;

revoke all on function
  public.stage_check_text(uuid, text, integer, jsonb),
  public.stage_check_row_slice(uuid, text, integer, integer, jsonb),
  public.clear_staged_check(uuid),
  public._e2_write_collection_rows(uuid, uuid, date, uuid, text, jsonb, uuid[]),
  public.begin_staged_persist(jsonb),
  public.flush_check_chunk(uuid, text, integer),
  public.flush_check_row_slice(uuid, text, integer),
  public.flush_check_column(uuid, text),
  public.finish_staged_check(jsonb)
  from public, anon, authenticated, service_role;

grant execute on function
  public.stage_check_text(uuid, text, integer, jsonb),
  public.stage_check_row_slice(uuid, text, integer, integer, jsonb),
  public.clear_staged_check(uuid),
  public.begin_staged_persist(jsonb),
  public.flush_check_chunk(uuid, text, integer),
  public.flush_check_row_slice(uuid, text, integer),
  public.flush_check_column(uuid, text),
  public.finish_staged_check(jsonb)
  to service_role;

commit;
