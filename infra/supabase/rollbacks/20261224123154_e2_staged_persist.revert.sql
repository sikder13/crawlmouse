-- E-2 ROLLBACK DRAFT (issue #492): reverts e2-migration-draft.sql.
--
-- DRAFT FOR REVIEW ONLY. Not applied anywhere. Not in infra/supabase/rollbacks yet.
-- Proposed file name once approved:
--   infra/supabase/rollbacks/20261223000001_e2_staged_persist.revert.sql
--
-- Restores stage_check_rows and reap_stalled_checks to migration 008's bodies, restores fail_check
-- to R1's body (20261203000001), drops all E-2 functions and tables (persist_state,
-- persist_row_slices), deletes any E-2-only persist_chunks rows, and restores persist_chunks'
-- original columns and constraints. Every statement is re-runnable.

begin;

-- Fail fast instead of queueing audits and page loads behind a lock held on checks.
set local lock_timeout = '5s';

drop function if exists public.finish_staged_check(jsonb);
drop function if exists public.flush_check_column(uuid, text);
drop function if exists public.flush_check_row_slice(uuid, text, integer);
drop function if exists public.flush_check_chunk(uuid, text, integer);
drop function if exists public.begin_staged_persist(jsonb);
drop function if exists public._e2_write_collection_rows(uuid, uuid, date, uuid, text, jsonb, uuid[]);
drop function if exists public.clear_staged_check(uuid);
drop function if exists public.stage_check_row_slice(uuid, text, integer, integer, jsonb);
drop function if exists public.stage_check_text(uuid, text, integer, jsonb);
drop function if exists public.persist_staged_check(jsonb);

drop table if exists public.persist_state;
drop table if exists public.persist_row_slices;

-- Restore stage_check_rows (migration 008 body).
create or replace function public.stage_check_rows(p_check uuid, p_collection text, p_chunk integer,
                                                   p_rows jsonb)
returns boolean
language plpgsql
volatile
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_status text;
begin
  if p_collection is null or p_collection not in ('page_results', 'link_edges', 'access_tests')
     or p_chunk is null or jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'stage_check_rows: a collection, a chunk number and an array of rows are required'
      using errcode = '22023';
  end if;
  select status into v_status from public.checks where id = p_check for share;
  if not found then
    raise exception 'stage_check_rows: check % not found', p_check using errcode = 'P0002';
  end if;
  if v_status in ('finished', 'partial') then
    return false;
  end if;
  if v_status <> 'running' then
    raise exception 'stage_check_rows: check % is %, not running', p_check, v_status
      using errcode = '55000';
  end if;
  if p_chunk = 0 then
    delete from public.persist_chunks where check_id = p_check and collection = p_collection;
  end if;
  insert into public.persist_chunks (check_id, collection, chunk, rows)
  values (p_check, p_collection, p_chunk, p_rows)
  on conflict (check_id, collection, chunk) do update set rows = excluded.rows;
  return true;
end;
$$;

-- Restore fail_check (migration 20261203000001_v2_r1_deferred_keeps_progress.sql body).
create or replace function public.fail_check(p_check uuid, p_reason text, p_run text default null)
returns boolean
language plpgsql
volatile
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_moved boolean;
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
           deferred_until = null
     where c.status in ('queued', 'running', 'deferred')
       and case when p_check is not null then c.id = p_check else c.inngest_run_id = p_run end
    returning c.id
  ), released as (
    update public.crawl_batches b
       set status = 'released'
     where b.check_id in (select f.id from failed f) and b.status = 'posted'
  ), unstaged as (
    delete from public.persist_chunks s where s.check_id in (select f.id from failed f)
  )
  select exists (select 1 from failed) into v_moved;
  return v_moved or exists (
    select 1 from public.checks c
     where c.status = 'failed' and c.failure_reason = p_reason
       and case when p_check is not null then c.id = p_check else c.inngest_run_id = p_run end);
end;
$$;

-- Restore reap_stalled_checks (migration 008 body).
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
           failure_reason = case when c.inngest_run_id is null then v_not_started else v_stalled end,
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
  ), unstaged as (
    delete from public.persist_chunks s where s.check_id in (select r.id from reaped r)
  )
  select r.id, r.site_id, r.failure_reason from reaped r;
end;
$$;

delete from public.persist_chunks
 where collection not in ('page_results', 'link_edges', 'access_tests');

drop index if exists public.persist_chunks_staged_at_idx;

-- Drop the E-2 replay marker added to checks.
alter table public.checks drop column if exists persist_replay;

alter table public.persist_chunks drop constraint if exists persist_chunks_text_strings;
alter table public.persist_chunks drop constraint if exists persist_chunks_kind_collection;
alter table public.persist_chunks drop constraint if exists persist_chunks_byte_length;
alter table public.persist_chunks drop constraint if exists persist_chunks_kind;

alter table public.persist_chunks drop column if exists verified_fix_ids;
alter table public.persist_chunks drop column if exists withheld_count;
alter table public.persist_chunks drop column if exists written_count;
alter table public.persist_chunks drop column if exists flushed;
alter table public.persist_chunks drop column if exists staged_at;
alter table public.persist_chunks drop column if exists byte_length;
alter table public.persist_chunks drop column if exists kind;

alter table public.persist_chunks drop constraint if exists persist_chunks_collection_check;
alter table public.persist_chunks add constraint persist_chunks_collection_check
  check (collection in ('page_results', 'link_edges', 'access_tests'));

commit;
