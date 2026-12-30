-- Ticket 0b, corrected. Additive. NOT APPLIED ANYWHERE.
-- Apply only after UD has seen this corrected SQL and said so, only after 0a is deployed,
-- and on staging only when no audit is queued or running. Then run the six deletion proofs.
-- Production only on UD's word. The migration file and this rollback are committed in the
-- same hour as any production apply.
--
--   1. before/after are checked by the immutable helper public.jsonb_lines_ok, not by a subquery.
--   2. The subject check is dropped by its real catalog name, changes_subject_check
--      (confirmed on staging qfgkrnnjuiasahspavbc, pg_constraint). Dropped without IF EXISTS,
--      so a different name stops the migration instead of leaving the old seven-subject rule.
--   3. changes_check_or_look: check (check_id is not null or look_id is not null).
--   4. incidents.level is one of 'urgent', 'worth_knowing', 'for_the_record'.
--   5. changes_idempotency_uq is not changed here.
--
-- One transaction, so a failure leaves nothing half applied.


set local lock_timeout = '5s';

alter table public.changes alter column check_id drop not null;

alter table public.changes add column if not exists source text;
alter table public.changes add column if not exists about_host text;
alter table public.changes add column if not exists evidence jsonb;
alter table public.changes add column if not exists before jsonb;
alter table public.changes add column if not exists after jsonb;
alter table public.changes add column if not exists incident_id uuid;
alter table public.changes add column if not exists look_id uuid;

alter table public.changes drop constraint if exists changes_source_check;
alter table public.changes add constraint changes_source_check check (
  source is null or source in (
    'full_audit', 'daily_look', 'hourly_robots_read', 'deploy_look', 'rival_look', 'fix_retest'));

alter table public.changes drop constraint if exists changes_about_host_check;
alter table public.changes add constraint changes_about_host_check check (
  about_host is null or (length(about_host) between 1 and 253 and about_host = lower(about_host)));

alter table public.changes drop constraint if exists changes_evidence_check;
alter table public.changes add constraint changes_evidence_check check (
  evidence is null or (
    jsonb_typeof(evidence) = 'object'
    and evidence ? 'class' and evidence ? 'pointer'
    and evidence ->> 'class' in ('declared', 'simulated', 'observed')
    and jsonb_typeof(evidence -> 'pointer') = 'string'
    and octet_length(evidence ->> 'pointer') between 1 and 500
    and (evidence - 'class' - 'pointer') = '{}'::jsonb));

-- A check constraint cannot hold a subquery, so the line test lives in a function.
-- True only for a JSON array of at most 50 items, every item a string of at most 500 bytes.
-- A SQL-standard body is parsed at creation, so a mistake fails here, not on the first insert.
create or replace function public.jsonb_lines_ok(p_lines jsonb)
returns boolean
language sql
immutable
parallel safe
set search_path = pg_catalog, pg_temp
return p_lines is not null
   and pg_catalog.jsonb_typeof(p_lines) = 'array'
   and pg_catalog.jsonb_array_length(p_lines) <= 50
   and not exists (
     select 1
       from pg_catalog.jsonb_array_elements(p_lines) as e(v)
      where pg_catalog.jsonb_typeof(e.v) <> 'string'
         or pg_catalog.octet_length(e.v #>> '{}') > 500);

revoke all on function public.jsonb_lines_ok(jsonb) from public, anon, authenticated;
grant execute on function public.jsonb_lines_ok(jsonb) to service_role;

alter table public.changes drop constraint if exists changes_before_check;
alter table public.changes add constraint changes_before_check check (
  before is null or public.jsonb_lines_ok(before));

alter table public.changes drop constraint if exists changes_after_check;
alter table public.changes add constraint changes_after_check check (
  after is null or public.jsonb_lines_ok(after));

-- Real name from the catalog: changes_subject_check.
alter table public.changes drop constraint changes_subject_check;
alter table public.changes add constraint changes_subject_check check (
  subject in (
    'crawler_access', 'text_without_js', 'grade', 'orphans', 'content', 'structure', 'deploy',
    'page_state', 'rival_access', 'rival_text', 'rival_pages'));

alter table public.changes drop constraint if exists changes_rival_no_fix;
alter table public.changes add constraint changes_rival_no_fix check (
  subject not in ('rival_access', 'rival_text', 'rival_pages') or fix_id is null);

alter table public.changes drop constraint if exists changes_rival_host;
alter table public.changes add constraint changes_rival_host check (
  subject not in ('rival_access', 'rival_text', 'rival_pages') or about_host is not null);

-- An event with no check must name its look.
alter table public.changes drop constraint if exists changes_check_or_look;
alter table public.changes add constraint changes_check_or_look check (
  check_id is not null or look_id is not null);

create table if not exists public.incidents (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  opened_at timestamptz not null,
  closed_at timestamptz,
  level text not null,
  cause_key text not null,
  acknowledged_by uuid references public.seats (id) on delete set null,
  acknowledged_at timestamptz,
  accepted_by uuid references public.seats (id) on delete set null,
  accepted_at timestamptz,
  -- Recovered is a message kind, not a level.
  constraint incidents_level_check check (level in ('urgent', 'worth_knowing', 'for_the_record')),
  constraint incidents_closed_after_open check (closed_at is null or closed_at >= opened_at),
  constraint incidents_ack_pair check ((acknowledged_by is null) = (acknowledged_at is null)),
  constraint incidents_accept_pair check ((accepted_by is null) = (accepted_at is null))
);

create index if not exists incidents_site_opened_idx on public.incidents (site_id, opened_at desc);
create index if not exists changes_incident_idx on public.changes (incident_id) where incident_id is not null;
create index if not exists changes_look_idx on public.changes (look_id) where look_id is not null;

alter table public.changes drop constraint if exists changes_incident_id_fkey;
alter table public.changes add constraint changes_incident_id_fkey
  foreign key (incident_id) references public.incidents (id) on delete set null;

alter table public.incidents enable row level security;
revoke all on table public.incidents from public, anon, authenticated;
grant select, insert, update, delete on table public.incidents to service_role;

-- The removed-site purge deletes the site's changes by site_id and leaves the site row.
-- Incidents must go in the same call, or they outlive the events they group.
-- The body below is the current one (staging catalog, same as
-- infra/supabase/migrations/20261121000001_v2_gl_removed_site_purge.sql), plus the incidents delete.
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

-- The idempotency index stays as it is in 0b:
--   changes_idempotency_uq (check_id, kind, subject, "where", ua, fix_id) NULLS NOT DISTINCT
-- The pull request that first writes an event with no check changes it, and says so in its title.
-- _e2_write_collection_rows inserts changes with "on conflict do nothing" and names no target,
-- so it infers every unique index on changes: the primary key (id) and changes_idempotency_uq.

