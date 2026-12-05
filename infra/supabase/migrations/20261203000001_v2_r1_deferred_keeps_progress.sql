-- v2 R1: a check that is waiting to resume keeps its progress and its start time.
--
-- R1 defers a check that ran out of time, or that a site asked to slow down, and resumes it later
-- by itself. While it waits, its page shows what finished, labelled partial, with the time the rest
-- resumes. Two rules stood in the way:
--   - checks_progress allowed progress only while running, so a deferred row lost it;
--   - checks_not_started forbade started_at on a deferred check, so it lost its start time too.
--
-- The new rules:
--   - checks_progress: a running check has progress. A deferred check may keep it, and when it does,
--     it has started. No other status has progress.
--   - checks_not_started: a queued check has not started. A deferred check may have.
--
-- No row changes. One function changes (fail_check, below). Claiming stays queued-only; the
-- running/deferred flips are direct updates. Every row stored under the old rules passes the new.
alter table public.checks drop constraint checks_progress;
alter table public.checks add constraint checks_progress check (
  case status
    when 'running' then progress is not null
    when 'deferred' then progress is null or started_at is not null
    else progress is null
  end);

alter table public.checks drop constraint checks_not_started;
alter table public.checks add constraint checks_not_started check (
  status <> 'queued' or started_at is null);

-- A check that is waiting to resume can still be failed: a customer cancelling, a removed site, the
-- pause gate. fail_check now moves a deferred check too, clearing deferred_until as a failed check
-- must. Otherwise the body is 20261109000001_v2_008_pipeline.sql's, and create or replace keeps
-- its owner and grants.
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
