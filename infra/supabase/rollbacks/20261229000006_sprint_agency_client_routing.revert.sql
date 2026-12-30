-- Rollback for Sprint DB Change 5 (05_agency_client_routing.sql).
-- Refuses to run if public.client_alert_routes is not empty.


set local lock_timeout = '5s';

do $$
begin
  if exists (select 1 from public.client_alert_routes) then
    raise exception 'rollback 05: public.client_alert_routes is not empty';
  end if;
end;
$$;

-- Restore Change 4 version of delete_removed_site_checks.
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
  delete from public.deploy_hooks dh where dh.site_id = p_site;
  delete from public.webhook_destinations wd where wd.site_id = p_site;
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

drop table if exists public.client_alert_routes;
drop function if exists public.client_alert_routes_delete_secret();
drop function if exists public.client_alert_routes_agency_check();

