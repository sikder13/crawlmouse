-- Rollback for Sprint DB Change 4 (04_webhooks_and_deploy_hooks.sql).
-- Refuses to run if webhook_destinations has rows or deploy_hooks uses new providers/columns.


set local lock_timeout = '5s';

do $$
begin
  if exists (select 1 from public.webhook_destinations) then
    raise exception 'rollback 04: public.webhook_destinations is not empty';
  end if;
  if exists (
    select 1 from public.deploy_hooks
     where provider not in ('vercel', 'generic')
        or label is not null or last_deploy_ref is not null) then
    raise exception 'rollback 04: public.deploy_hooks uses new providers or columns';
  end if;
end;
$$;

-- Restore Change 3 version of delete_removed_site_checks.
create or replace function public.delete_removed_site_checks(p_site uuid, p_before timestamptz,
                                                             p_checks uuid[])
returns integer
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_count integer;
begin
  perform 1
     from public.sites s
    where s.id = p_site
      and s.account_id is not null
      and s.removed_at is not null
      and s.removed_at < p_before
      for update;
  if not found then
    return null;
  end if;
  if exists (select 1 from public.checks c
              where c.site_id = p_site and c.status in ('queued', 'running')) then
    return null;
  end if;

  update public.alert_rules r
     set last_fired_at = null, last_fired_check_id = null
   where r.last_fired_check_id = any (p_checks);

  delete from public.changes ch where ch.site_id = p_site;
  delete from public.looks l where l.site_id = p_site;
  delete from public.watched_pages wp where wp.site_id = p_site;
  delete from public.incident_deliveries d where d.site_id = p_site;
  delete from public.incidents i where i.site_id = p_site;
  delete from public.site_fixes f where f.site_id = p_site;

  with gone as (
    delete from public.checks c
     where c.site_id = p_site and c.id = any (p_checks)
    returning 1)
  select pg_catalog.count(*)::integer into v_count from gone;
  return v_count;
end;
$$;

alter function public.delete_removed_site_checks(uuid, timestamptz, uuid[]) owner to postgres;

revoke select (label, last_deploy_ref) on public.deploy_hooks from authenticated;
drop index if exists public.deploy_hooks_site_active_uq;
alter table public.deploy_hooks drop constraint if exists deploy_hooks_deploy_ref_check;
alter table public.deploy_hooks drop constraint if exists deploy_hooks_label_check;
alter table public.deploy_hooks drop column if exists last_deploy_ref;
alter table public.deploy_hooks drop column if exists label;
alter table public.deploy_hooks drop constraint deploy_hooks_provider_check;
alter table public.deploy_hooks add constraint deploy_hooks_provider_check check (
  provider in ('vercel', 'generic'));

drop table if exists public.webhook_destinations;
drop function if exists public.webhook_destinations_entitlement_check();
drop function if exists public.webhook_destinations_delete_secrets();

