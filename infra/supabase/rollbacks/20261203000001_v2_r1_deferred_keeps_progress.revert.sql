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
