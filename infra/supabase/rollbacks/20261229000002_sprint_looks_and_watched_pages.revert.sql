-- Rollback for Sprint DB Change 1 (01_looks_and_watched_pages.sql).
-- Refuses to run if looks or watched_pages contain live rows.


set local lock_timeout = '5s';

do $$
begin
  if exists (select 1 from public.looks) then
    raise exception 'rollback 01: public.looks is not empty';
  end if;
  if exists (select 1 from public.watched_pages) then
    raise exception 'rollback 01: public.watched_pages is not empty';
  end if;
end;
$$;

-- Restore Ticket 0b version of delete_removed_site_checks.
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

revoke select (
  source, about_host, evidence, before, after, incident_id, look_id
) on public.changes from authenticated;

alter table public.changes drop constraint if exists changes_look_id_fkey;
drop table if exists public.watched_pages;
drop function if exists public.watched_pages_cap_check();
drop table if exists public.looks;

