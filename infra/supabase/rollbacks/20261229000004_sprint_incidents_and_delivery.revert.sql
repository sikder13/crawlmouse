-- Rollback for Sprint DB Change 3 (03_incidents_and_delivery.sql).
-- Refuses to run if incident_deliveries has rows or incidents uses the new columns.


set local lock_timeout = '5s';

do $$
begin
  if exists (select 1 from public.incident_deliveries) then
    raise exception 'rollback 03: public.incident_deliveries is not empty';
  end if;
  if exists (
    select 1 from public.incidents
     where close_reason is not null or acknowledged_note is not null
        or accepted_note is not null or five_part is not null) then
    raise exception 'rollback 03: public.incidents uses new columns';
  end if;
end;
$$;

-- Restore Change 1 version of delete_removed_site_checks.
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

drop table if exists public.incident_deliveries;

drop policy if exists incidents_member_read on public.incidents;
revoke all on table public.incidents from authenticated;

drop index if exists public.incidents_open_level_idx;
drop index if exists public.incidents_site_cause_open_uq;

alter table public.incidents drop constraint if exists incidents_five_part_check;
alter table public.incidents drop constraint if exists incidents_accept_note_check;
alter table public.incidents drop constraint if exists incidents_ack_note_check;
alter table public.incidents drop constraint if exists incidents_close_reason_pair;
alter table public.incidents drop constraint if exists incidents_close_reason_check;
alter table public.incidents drop constraint if exists incidents_last_seen_after_open;

alter table public.incidents drop column if exists five_part;
alter table public.incidents drop column if exists accepted_note;
alter table public.incidents drop column if exists acknowledged_note;
alter table public.incidents drop column if exists close_reason;
alter table public.incidents drop column if exists last_seen_at;

