-- v2 R1: a failure reason for a deferred check that did not resume.
--
-- R1 defers a check and schedules its continuation as a future check.requested event. If that
-- event never arrives, the check would stay deferred, its page reading "resuming shortly", for
-- good. The reaper (inngest/check-reaper.ts) now fails such a check once its resume time is
-- RESUME_GRACE_S past (apps/web/lib/v2/pipeline/limits.ts), through fail_check, with the reason
-- `not_resumed`.
--
-- check_failure_reasons() (migration 008, last replaced by 20261122000002) is the closed list
-- fail_check and reap_stalled_checks refuse to write outside. This replaces it with FAILURE_REASONS
-- in inngest/check-events.ts, in its order, which adds `not_resumed` after `not_started`;
-- __tests__/v2-008-pipeline.test.ts holds the two equal. No table, column, row or other function
-- changes. Until this is applied, fail_check refuses the word and the reaper stores `stalled`
-- instead (apps/web/lib/v2/pipeline/steps/lifecycle.ts). `create or replace` keeps the function's
-- owner and grants; they are stated again below all the same.

create or replace function public.check_failure_reasons()
returns text[]
language sql
immutable
set search_path = pg_catalog, public, pg_temp
as $$
  select array['paused', 'site_busy', 'canceled', 'stalled', 'not_started', 'not_resumed',
               'worker_redeployed', 'worker_unavailable', 'capacity_wait_exceeded',
               'site_unreachable', 'nothing_read', 'build_failed', 'persist_failed',
               'internal']::text[]
$$;

alter function public.check_failure_reasons() owner to postgres;
revoke all on function public.check_failure_reasons() from public, anon, authenticated, service_role;
grant execute on function public.check_failure_reasons() to service_role;
