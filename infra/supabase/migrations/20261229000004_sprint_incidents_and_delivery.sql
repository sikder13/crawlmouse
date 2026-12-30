-- Sprint DB Change 3: Alerts core — extend public.incidents and add public.incident_deliveries.
-- Prerequisite: Ticket 0b (creates public.incidents) and Change 1 (public.looks).
-- Additive. Leaves legacy public.alert_events untouched. NOT APPLIED ANYWHERE.
-- Rollback: 03_incidents_and_delivery.rollback.sql.


set local lock_timeout = '5s';

-- 1. Extend public.incidents for recovery, "I'm on it" (acknowledge), "This is intended" (accept),
--    and the five-part message snapshot.
alter table public.incidents add column if not exists last_seen_at timestamptz;
update public.incidents set last_seen_at = opened_at where last_seen_at is null;
alter table public.incidents alter column last_seen_at set not null;
alter table public.incidents alter column last_seen_at set default now();

alter table public.incidents add column if not exists close_reason text;
alter table public.incidents add column if not exists acknowledged_note text;
alter table public.incidents add column if not exists accepted_note text;
alter table public.incidents add column if not exists five_part jsonb;

alter table public.incidents drop constraint if exists incidents_last_seen_after_open;
alter table public.incidents add constraint incidents_last_seen_after_open check (
  last_seen_at >= opened_at);

alter table public.incidents drop constraint if exists incidents_close_reason_check;
alter table public.incidents add constraint incidents_close_reason_check check (
  close_reason is null or close_reason in ('recovered', 'accepted', 'superseded'));

alter table public.incidents drop constraint if exists incidents_close_reason_pair;
alter table public.incidents add constraint incidents_close_reason_pair check (
  (closed_at is null) = (close_reason is null));

alter table public.incidents drop constraint if exists incidents_ack_note_check;
alter table public.incidents add constraint incidents_ack_note_check check (
  acknowledged_note is null
  or (acknowledged_at is not null and length(acknowledged_note) between 1 and 500));

alter table public.incidents drop constraint if exists incidents_accept_note_check;
alter table public.incidents add constraint incidents_accept_note_check check (
  accepted_note is null
  or (accepted_at is not null and length(accepted_note) between 1 and 500));

-- Five-part message, the five parts approved on the Incident board:
-- what_changed, where, likely_cause, next_step, what_tested. All five present, strings, 1 to 1,000 bytes.
-- "How it was seen" is not stored here; it is read from changes.source.
alter table public.incidents drop constraint if exists incidents_five_part_check;
alter table public.incidents add constraint incidents_five_part_check check (
  five_part is null or (
    jsonb_typeof(five_part) = 'object'
    and five_part ?& array['what_changed', 'where', 'likely_cause', 'next_step', 'what_tested']
    and (five_part - 'what_changed' - 'where' - 'likely_cause' - 'next_step' - 'what_tested') = '{}'::jsonb
    and jsonb_typeof(five_part -> 'what_changed') = 'string'
    and jsonb_typeof(five_part -> 'where') = 'string'
    and jsonb_typeof(five_part -> 'likely_cause') = 'string'
    and jsonb_typeof(five_part -> 'what_tested') = 'string'
    and jsonb_typeof(five_part -> 'next_step') = 'string'
    and octet_length(five_part ->> 'what_changed') between 1 and 1000
    and octet_length(five_part ->> 'where') between 1 and 1000
    and octet_length(five_part ->> 'likely_cause') between 1 and 1000
    and octet_length(five_part ->> 'what_tested') between 1 and 1000
    and octet_length(five_part ->> 'next_step') between 1 and 1000));

-- At most one open incident per (site_id, cause_key).
create unique index if not exists incidents_site_cause_open_uq
  on public.incidents (site_id, cause_key) where closed_at is null;

-- Agency Today board and open-incident triage.
create index if not exists incidents_open_level_idx
  on public.incidents (level, opened_at desc) where closed_at is null;

-- Member read access for Timeline, incident detail, and Agency Today board.
grant select (
  id, site_id, opened_at, last_seen_at, closed_at, close_reason, level, cause_key,
  acknowledged_by, acknowledged_at, acknowledged_note,
  accepted_by, accepted_at, accepted_note, five_part
) on public.incidents to authenticated;

drop policy if exists incidents_member_read on public.incidents;
create policy incidents_member_read on public.incidents
  for select to authenticated using (public.is_member_for_site(site_id));

-- 2. Incident delivery ledger (replaces check_id-bound alert_events for incident alerts).
-- Retries update the same row in place (attempts 1..5), so retries add zero extra rows.
-- Stores only destination_hash (HMAC-SHA256) and a safe display label, never raw email/URL.
-- digest (the Friday 09:00 weekly digest) and test ("Send a test alert") belong to no incident:
-- incident_id is null exactly when message_kind is digest or test.
-- A bounced email is stored as status = 'failed' with reason = 'bounced'.
create table if not exists public.incident_deliveries (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid references public.incidents (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  account_id uuid not null references public.accounts (id) on delete cascade,
  idempotency_key text not null unique check (length(idempotency_key) between 1 and 200),
  message_kind text not null check (message_kind in ('opened', 'escalated', 'recovered', 'reminder', 'digest', 'test')),
  level text not null check (level in ('urgent', 'worth_knowing', 'for_the_record')),
  channel text not null check (channel in ('email', 'slack', 'webhook')),
  destination_hash text not null check (destination_hash ~ '^[0-9a-f]{64}$'),
  destination_label text check (destination_label is null or length(destination_label) between 1 and 120),
  status text not null check (status in ('pending', 'sent', 'failed', 'suppressed')),
  reason text check (reason is null or reason ~ '^[a-z0-9_]{1,40}$'),
  attempts smallint not null default 0 check (attempts between 0 and 5),
  http_status smallint check (http_status is null or http_status between 100 and 599),
  provider_message_id text check (provider_message_id is null or length(provider_message_id) <= 200),
  error_code text check (error_code is null or error_code ~ '^[a-z0-9_]{1,40}$'),
  next_retry_at timestamptz,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint incident_deliveries_site_account_fkey foreign key (site_id, account_id)
    references public.sites (id, account_id) on delete cascade,
  constraint incident_deliveries_incident_kind check (
    (incident_id is null) = (message_kind in ('digest', 'test'))),
  constraint incident_deliveries_sent check ((status = 'sent') = (sent_at is not null)),
  constraint incident_deliveries_reason check (
    (status in ('pending', 'sent') and reason is null)
    or (status in ('failed', 'suppressed') and reason is not null)),
  constraint incident_deliveries_suppressed check (
    status <> 'suppressed' or (attempts = 0 and next_retry_at is null))
);

create index if not exists incident_deliveries_incident_idx
  on public.incident_deliveries (incident_id, created_at desc);
create index if not exists incident_deliveries_site_created_idx
  on public.incident_deliveries (site_id, created_at desc);
create index if not exists incident_deliveries_account_idx
  on public.incident_deliveries (account_id);
create index if not exists incident_deliveries_retry_idx
  on public.incident_deliveries (next_retry_at)
  where status = 'failed' and next_retry_at is not null;

alter table public.incident_deliveries enable row level security;
revoke all on table public.incident_deliveries from public, anon, authenticated;
grant select, insert, update, delete on table public.incident_deliveries to service_role;
grant select (
  id, incident_id, site_id, account_id, message_kind, level, channel,
  destination_label, status, reason, attempts, http_status, error_code,
  created_at, sent_at, updated_at
) on public.incident_deliveries to authenticated;

drop policy if exists incident_deliveries_member_read on public.incident_deliveries;
create policy incident_deliveries_member_read on public.incident_deliveries
  for select to authenticated using (public.is_member_for_site(site_id));

-- 3. Update removed-site purge to delete incident_deliveries explicitly before incidents.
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

