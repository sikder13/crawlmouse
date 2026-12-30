-- Store how an incident was first seen.
-- Prerequisite: 20261229000004_sprint_incidents_and_delivery.
-- Rollback: infra/supabase/rollbacks/20261230000001_incident_seen_source.revert.sql.
-- Apply before the code that reads or writes seen_source is deployed.

set local lock_timeout = '5s';

alter table public.incidents add column if not exists seen_source text;
alter table public.incidents drop constraint if exists incidents_seen_source_check;
alter table public.incidents add constraint incidents_seen_source_check check (
  seen_source is null or seen_source in (
    'full_audit', 'daily_look', 'hourly_robots_read', 'deploy_look',
    'rival_look', 'fix_retest', 'manual_look'));
grant select (seen_source) on public.incidents to authenticated;
