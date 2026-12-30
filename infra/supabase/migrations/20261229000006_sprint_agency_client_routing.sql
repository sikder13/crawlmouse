-- Sprint DB Change 5: Per-client alert routing on Agency (public.client_alert_routes).
-- Prerequisite: Change 4 (references public.webhook_destinations and extends delete_removed_site_checks).
-- Additive. NOT APPLIED ANYWHERE.
-- Rollback: 05_agency_client_routing.rollback.sql.


set local lock_timeout = '5s';

-- Per-client (by normalized sites.client_name) or per-site alert routing for Agency accounts.
-- Resolution order at send time:
--   1. Enabled site-specific route (site_id = site.id)
--   2. Enabled client-group route (client_key = lower(btrim(site.client_name)))
--   3. Account default destinations (account_slack_destinations, account webhook, account email)
-- email_recipients are validated in the app (the database only caps the list at 10).
-- Client-specific Slack webhook URLs live in vault.secrets (named client_slack_webhook:<route_id>)
-- and are deleted automatically by BEFORE DELETE trigger when a route, site, or account goes.
create table if not exists public.client_alert_routes (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id) on delete cascade,
  site_id uuid,
  client_key text,
  client_label text,
  enabled boolean not null default true,
  min_level text not null default 'worth_knowing'
    check (min_level in ('urgent', 'worth_knowing', 'for_the_record')),
  email_recipients text[] not null default '{}',
  slack_vault_secret_id uuid,
  slack_last4 text check (slack_last4 is null or length(slack_last4) = 4),
  slack_channel_label text check (slack_channel_label is null or length(slack_channel_label) between 1 and 80),
  webhook_destination_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint client_alert_routes_site_account_fkey foreign key (site_id, account_id)
    references public.sites (id, account_id) on delete cascade,
  constraint client_alert_routes_target_xor check (
    ((site_id is not null)::integer + (client_key is not null)::integer) = 1),
  constraint client_alert_routes_client_pair check ((client_key is null) = (client_label is null)),
  constraint client_alert_routes_client_key_norm check (
    client_key is null
    or (length(client_key) between 1 and 120 and client_key = lower(btrim(client_key)))),
  constraint client_alert_routes_client_label_len check (
    client_label is null or length(client_label) between 1 and 120),
  constraint client_alert_routes_slack_pair check (
    (slack_vault_secret_id is null) = (slack_last4 is null)),
  constraint client_alert_routes_emails_cap check (cardinality(email_recipients) <= 10),
  -- Same account only: the destination must belong to the route's account (needs Change 4's
  -- unique (id, account_id)). Deleting the destination clears only webhook_destination_id.
  constraint client_alert_routes_webhook_account_fkey
    foreign key (webhook_destination_id, account_id)
    references public.webhook_destinations (id, account_id)
    on delete set null (webhook_destination_id)
);

create unique index if not exists client_alert_routes_account_client_uq
  on public.client_alert_routes (account_id, client_key) where client_key is not null;
create unique index if not exists client_alert_routes_account_site_uq
  on public.client_alert_routes (account_id, site_id) where site_id is not null;
create index if not exists client_alert_routes_account_idx
  on public.client_alert_routes (account_id);
create index if not exists client_alert_routes_webhook_idx
  on public.client_alert_routes (webhook_destination_id) where webhook_destination_id is not null;

-- Agency-only entitlement check (matches alert_rules_entitlement_check pattern).
create or replace function public.client_alert_routes_agency_check()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_tier text;
begin
  if tg_op = 'UPDATE' and not new.enabled and new.account_id = old.account_id then
    return new;
  end if;
  select case
           when a.state = 'pro_trial' and a.trial_variant = 'no_card'
             then case when now() < a.trial_ends_at then a.tier else 'free' end
           when a.state = 'past_due'
             then case when now() < a.past_due_since + interval '168 hours' then a.past_due_tier else 'free' end
           else a.tier
         end
    into v_tier
    from public.accounts a
   where a.id = new.account_id and a.deleted_at is null and a.deletion_confirmed_at is null;
  if v_tier is distinct from 'agency' then
    raise exception 'client_alert_routes: per-client routing requires Agency tier' using errcode = '23514';
  end if;
  return new;
end;
$$;

alter function public.client_alert_routes_agency_check() owner to postgres;
revoke all on function public.client_alert_routes_agency_check() from public, anon, authenticated, service_role;

drop trigger if exists client_alert_routes_agency_check on public.client_alert_routes;
create trigger client_alert_routes_agency_check
  before insert or update of account_id, enabled on public.client_alert_routes
  for each row execute function public.client_alert_routes_agency_check();

-- Clean up client Slack Vault secret on row delete or cascade.
create or replace function public.client_alert_routes_delete_secret()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if old.slack_vault_secret_id is not null then
    delete from vault.secrets where id = old.slack_vault_secret_id;
  end if;
  return old;
end;
$$;

alter function public.client_alert_routes_delete_secret() owner to postgres;
revoke all on function public.client_alert_routes_delete_secret() from public, anon, authenticated, service_role;

drop trigger if exists client_alert_routes_delete_secret on public.client_alert_routes;
create trigger client_alert_routes_delete_secret
  before delete on public.client_alert_routes
  for each row execute function public.client_alert_routes_delete_secret();

-- RLS and explicit column grants (slack_vault_secret_id is NEVER granted to authenticated).
alter table public.client_alert_routes enable row level security;
revoke all on table public.client_alert_routes from public, anon, authenticated;
grant select, insert, update, delete on table public.client_alert_routes to service_role;
grant select (
  id, account_id, site_id, client_key, client_label, enabled, min_level,
  email_recipients, slack_last4, slack_channel_label, webhook_destination_id,
  created_at, updated_at
) on public.client_alert_routes to authenticated;

drop policy if exists client_alert_routes_member_read on public.client_alert_routes;
create policy client_alert_routes_member_read on public.client_alert_routes
  for select to authenticated using (
    case when site_id is not null then public.is_member_for_site(site_id)
         else public.is_member(account_id) end);

-- Update removed-site purge to remove per-site routes (triggering Vault secret cleanup).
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
  delete from public.client_alert_routes car where car.site_id = p_site;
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

