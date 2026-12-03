-- Revert of infra/supabase/migrations/20261203000001_v2_r1_deferred_keeps_progress.sql. It puts back
-- the two rules of 20261102000001_v2_003_sites_checks.sql.
--
-- The old rules reject a deferred check that kept its progress or its start time, so this clears
-- both on such rows first, which is what a deferred check held before R1. Its batch rows and
-- deferred_until are left alone; when it resumes, it claims and starts again as before R1.
update public.checks
set progress = null, started_at = null
where status = 'deferred' and (progress is not null or started_at is not null);

alter table public.checks drop constraint checks_progress;
alter table public.checks add constraint checks_progress check ((status = 'running') = (progress is not null));

alter table public.checks drop constraint checks_not_started;
alter table public.checks add constraint checks_not_started check (
  status not in ('queued', 'deferred') or started_at is null);

-- fail_check as 20261109000001_v2_008_pipeline.sql wrote it: queued and running checks only.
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
           progress = null
     where c.status in ('queued', 'running')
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
