-- Revert of Ticket 0b, corrected. NOT APPLIED ANYWHERE.
-- Refuses if any row already uses the new shape, so a rollback cannot drop stored events
-- or fail halfway on NOT NULL. If it refuses, stop and decide. Do not delete those rows to force it.
-- Drops public.jsonb_lines_ok after the two checks that call it.
-- Restores the seven-subject rule under the real catalog name, changes_subject_check.


set local lock_timeout = '5s';

lock table public.changes in access exclusive mode;

do $$
begin
  if exists (select 1 from public.changes where check_id is null) then
    raise exception 'ticket 0b rollback: a change has no check_id';
  end if;
  if exists (
    select 1 from public.changes
     where source is not null or about_host is not null or evidence is not null
        or before is not null or after is not null or incident_id is not null or look_id is not null
        or subject in ('page_state', 'rival_access', 'rival_text', 'rival_pages')) then
    raise exception 'ticket 0b rollback: a change uses a new column or a new subject';
  end if;
  if exists (select 1 from public.incidents) then
    raise exception 'ticket 0b rollback: incidents is not empty';
  end if;
end;
$$;

-- Put delete_removed_site_checks back to the body in
-- infra/supabase/migrations/20261121000001_v2_gl_removed_site_purge.sql,
-- which does not delete incidents. Its owner and grants are unchanged by create or replace.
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
  delete from public.site_fixes f where f.site_id = p_site;

  with gone as (
    delete from public.checks c
     where c.site_id = p_site and c.id = any (p_checks)
    returning 1)
  select pg_catalog.count(*)::integer into v_count from gone;
  return v_count;
end;
$$;

alter table public.changes drop constraint if exists changes_incident_id_fkey;
drop index if exists public.changes_incident_idx;
drop index if exists public.changes_look_idx;
drop table if exists public.incidents;

alter table public.changes drop constraint if exists changes_check_or_look;
alter table public.changes drop constraint if exists changes_rival_host;
alter table public.changes drop constraint if exists changes_rival_no_fix;
alter table public.changes drop constraint if exists changes_source_check;
alter table public.changes drop constraint if exists changes_about_host_check;
alter table public.changes drop constraint if exists changes_evidence_check;
alter table public.changes drop constraint if exists changes_before_check;
alter table public.changes drop constraint if exists changes_after_check;

-- The checks that call the helper are gone, so the helper can go.
drop function if exists public.jsonb_lines_ok(jsonb);

alter table public.changes drop column if exists source;
alter table public.changes drop column if exists about_host;
alter table public.changes drop column if exists evidence;
alter table public.changes drop column if exists before;
alter table public.changes drop column if exists after;
alter table public.changes drop column if exists incident_id;
alter table public.changes drop column if exists look_id;

alter table public.changes drop constraint changes_subject_check;
alter table public.changes add constraint changes_subject_check check (
  subject in ('crawler_access', 'text_without_js', 'grade', 'orphans', 'content', 'structure', 'deploy'));

alter table public.changes alter column check_id set not null;

