-- Revert of infra/supabase/migrations/20261203000002_v2_r1_not_resumed.sql. It restores
-- 20261122000002's list of failure reasons, without `not_resumed`. A check already failed with the
-- word keeps it. With the list reverted, fail_check raises on the word and the reaper stores
-- `stalled` for a deferred check that did not resume (apps/web/lib/v2/pipeline/steps/lifecycle.ts),
-- for as long as the app holds that fallback.
create or replace function public.check_failure_reasons()
returns text[]
language sql
immutable
set search_path = pg_catalog, public, pg_temp
as $$
  select array['paused', 'site_busy', 'canceled', 'stalled', 'not_started', 'worker_redeployed',
               'worker_unavailable', 'capacity_wait_exceeded', 'site_unreachable', 'nothing_read',
               'build_failed', 'persist_failed', 'internal']::text[]
$$;

alter function public.check_failure_reasons() owner to postgres;
revoke all on function public.check_failure_reasons() from public, anon, authenticated, service_role;
grant execute on function public.check_failure_reasons() to service_role;
