/**
 * The per-client routing tables for a page test (issue #647): the part of the sprint's webhook and
 * routing migrations it needs. The save's own tests run on the migrations themselves, whose functions
 * and triggers this text does not have (app/api/sites/[id]/alert-route/route.test.ts).
 */
export const ROUTING_TABLES = `
create table if not exists public.webhook_destinations (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id) on delete cascade,
  site_id uuid,
  label text not null check (length(label) between 1 and 120),
  url_vault_secret_id uuid not null,
  signing_vault_secret_id uuid not null,
  url_host text not null check (length(url_host) between 1 and 253 and url_host = lower(url_host)),
  url_last4 text not null check (length(url_last4) = 4),
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint webhook_destinations_site_account_fkey foreign key (site_id, account_id)
    references public.sites (id, account_id) on delete cascade,
  constraint webhook_destinations_id_account_uq unique (id, account_id)
);
create unique index if not exists webhook_destinations_scope_uq
  on public.webhook_destinations (account_id, site_id) nulls not distinct;
create or replace function public.webhook_destinations_delete_secrets() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  delete from vault.secrets where id in (old.url_vault_secret_id, old.signing_vault_secret_id);
  return old;
end; $$;
drop trigger if exists webhook_destinations_delete_secrets on public.webhook_destinations;
create trigger webhook_destinations_delete_secrets before delete on public.webhook_destinations
  for each row execute function public.webhook_destinations_delete_secrets();
alter table public.webhook_destinations enable row level security;
revoke all on table public.webhook_destinations from public, anon, authenticated;
grant select, insert, update, delete on table public.webhook_destinations to service_role;
grant select (id, account_id, site_id, label, url_host, url_last4, enabled, created_at, updated_at)
  on public.webhook_destinations to authenticated;
drop policy if exists webhook_destinations_member_read on public.webhook_destinations;
create policy webhook_destinations_member_read on public.webhook_destinations
  for select to authenticated using (
    case when site_id is null then public.is_member(account_id)
         else public.is_member_for_site(site_id) end);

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
  slack_channel_label text
    check (slack_channel_label is null or length(slack_channel_label) between 1 and 80),
  webhook_destination_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint client_alert_routes_site_account_fkey foreign key (site_id, account_id)
    references public.sites (id, account_id) on delete cascade,
  constraint client_alert_routes_target_xor check (
    ((site_id is not null)::integer + (client_key is not null)::integer) = 1),
  constraint client_alert_routes_slack_pair check (
    (slack_vault_secret_id is null) = (slack_last4 is null)),
  constraint client_alert_routes_emails_cap check (cardinality(email_recipients) <= 10),
  constraint client_alert_routes_webhook_account_fkey
    foreign key (webhook_destination_id, account_id)
    references public.webhook_destinations (id, account_id)
    on delete set null (webhook_destination_id)
);
create unique index if not exists client_alert_routes_account_site_uq
  on public.client_alert_routes (account_id, site_id) where site_id is not null;
create or replace function public.client_alert_routes_agency_check() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  if tg_op = 'UPDATE' and not new.enabled and new.account_id = old.account_id then
    return new;
  end if;
  if (select a.tier from public.accounts a where a.id = new.account_id) is distinct from 'agency' then
    raise exception 'client_alert_routes: per-client routing requires Agency tier'
      using errcode = '23514';
  end if;
  return new;
end; $$;
drop trigger if exists client_alert_routes_agency_check on public.client_alert_routes;
create trigger client_alert_routes_agency_check
  before insert or update of account_id, enabled on public.client_alert_routes
  for each row execute function public.client_alert_routes_agency_check();
alter table public.client_alert_routes enable row level security;
revoke all on table public.client_alert_routes from public, anon, authenticated;
grant select, insert, update, delete on table public.client_alert_routes to service_role;
grant select (id, account_id, site_id, client_key, client_label, enabled, min_level,
  email_recipients, slack_last4, slack_channel_label, webhook_destination_id, created_at, updated_at)
  on public.client_alert_routes to authenticated;
drop policy if exists client_alert_routes_member_read on public.client_alert_routes;
create policy client_alert_routes_member_read on public.client_alert_routes
  for select to authenticated using (
    case when site_id is not null then public.is_member_for_site(site_id)
         else public.is_member(account_id) end);
`;
