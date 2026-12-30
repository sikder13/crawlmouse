-- Sprint DB Change 4: Outgoing webhooks (public.webhook_destinations) and deploy hook per site
-- (extend public.deploy_hooks). public.request_capped_check is not changed: a deploy hook on a
-- kept site starts a deploy_look, and the existing staging-site deploy check stays as it is.
-- Prerequisite: Change 3 (for delete_removed_site_checks ordering).
-- Additive / widening. NOT APPLIED ANYWHERE.
-- Rollback: 04_webhooks_and_deploy_hooks.rollback.sql.


set local lock_timeout = '5s';

-- 1. Outgoing webhook destinations (account-wide default or per-site override).
-- Follows the account_slack_destinations Vault pattern (20261112000002_v2_027b_account.sql):
-- raw HTTPS URLs and HMAC-SHA256 signing secrets live only in vault.secrets; this table stores
-- secret ids plus safe display metadata (host + last4). A BEFORE DELETE trigger removes both
-- Vault secrets when a row is deleted or cascaded.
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
  min_level text not null default 'worth_knowing'
    check (min_level in ('urgent', 'worth_knowing', 'for_the_record')),
  include_recovery boolean not null default true,
  last_delivered_at timestamptz,
  last_http_status smallint check (last_http_status is null or last_http_status between 100 and 599),
  consecutive_failures smallint not null default 0 check (consecutive_failures >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint webhook_destinations_site_account_fkey foreign key (site_id, account_id)
    references public.sites (id, account_id) on delete cascade
);

-- At most one account-wide default webhook and one per-site webhook in v1.
create unique index if not exists webhook_destinations_scope_uq
  on public.webhook_destinations (account_id, site_id) nulls not distinct;
-- Target of Change 5's composite foreign key, so a route can only name its own account's destination.
do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conrelid = 'public.webhook_destinations'::regclass
      and conname = 'webhook_destinations_id_account_uq'
  ) then
    alter table public.webhook_destinations
      add constraint webhook_destinations_id_account_uq unique (id, account_id);
  end if;
end
$$;
create index if not exists webhook_destinations_account_idx
  on public.webhook_destinations (account_id);
create index if not exists webhook_destinations_site_idx
  on public.webhook_destinations (site_id, account_id) where site_id is not null;

create or replace function public.webhook_destinations_delete_secrets()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  delete from vault.secrets where id in (old.url_vault_secret_id, old.signing_vault_secret_id);
  return old;
end;
$$;

alter function public.webhook_destinations_delete_secrets() owner to postgres;
revoke all on function public.webhook_destinations_delete_secrets() from public, anon, authenticated, service_role;

drop trigger if exists webhook_destinations_delete_secrets on public.webhook_destinations;
create trigger webhook_destinations_delete_secrets
  before delete on public.webhook_destinations
  for each row execute function public.webhook_destinations_delete_secrets();

-- Paid-plan entitlement check on outgoing webhooks (Pro or Agency, matching Slack).
create or replace function public.webhook_destinations_entitlement_check()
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
  if v_tier is null or v_tier not in ('pro', 'agency') then
    raise exception 'webhook_destinations: outgoing webhooks require a paid plan' using errcode = '23514';
  end if;
  return new;
end;
$$;

alter function public.webhook_destinations_entitlement_check() owner to postgres;
revoke all on function public.webhook_destinations_entitlement_check() from public, anon, authenticated, service_role;

drop trigger if exists webhook_destinations_entitlement_check on public.webhook_destinations;
create trigger webhook_destinations_entitlement_check
  before insert or update of account_id, enabled on public.webhook_destinations
  for each row execute function public.webhook_destinations_entitlement_check();

alter table public.webhook_destinations enable row level security;
revoke all on table public.webhook_destinations from public, anon, authenticated;
grant select, insert, update, delete on table public.webhook_destinations to service_role;
-- Vault secret ids are NEVER granted to authenticated.
grant select (
  id, account_id, site_id, label, url_host, url_last4, enabled, min_level,
  include_recovery, last_delivered_at, last_http_status, consecutive_failures,
  created_at, updated_at
) on public.webhook_destinations to authenticated;

drop policy if exists webhook_destinations_member_read on public.webhook_destinations;
create policy webhook_destinations_member_read on public.webhook_destinations
  for select to authenticated using (
    case when site_id is null then public.is_member(account_id)
         else public.is_member_for_site(site_id) end);

-- 2. Extend public.deploy_hooks for per-site deploy hooks on any kept site.
-- A deploy hook on a kept site starts a deploy_look (Change 1), not a full audit.
-- Real catalog constraint name confirmed on staging (qfgkrnnjuiasahspavbc): deploy_hooks_provider_check.
alter table public.deploy_hooks drop constraint deploy_hooks_provider_check;
alter table public.deploy_hooks add constraint deploy_hooks_provider_check check (
  provider in ('vercel', 'netlify', 'cloudflare', 'github', 'generic'));

alter table public.deploy_hooks add column if not exists label text;
alter table public.deploy_hooks add column if not exists last_deploy_ref text;

alter table public.deploy_hooks drop constraint if exists deploy_hooks_label_check;
alter table public.deploy_hooks add constraint deploy_hooks_label_check check (
  label is null or length(label) between 1 and 120);

alter table public.deploy_hooks drop constraint if exists deploy_hooks_deploy_ref_check;
alter table public.deploy_hooks add constraint deploy_hooks_deploy_ref_check check (
  last_deploy_ref is null or length(last_deploy_ref) <= 200);

-- At most one active (non-revoked) deploy hook per site; rotating revokes the old row first.
create unique index if not exists deploy_hooks_site_active_uq
  on public.deploy_hooks (site_id) where revoked_at is null;

grant select (label, last_deploy_ref) on public.deploy_hooks to authenticated;

-- 3. Update removed-site purge to clean up per-site deploy_hooks and webhook_destinations
--    (triggering Vault secret cleanup for per-site webhooks).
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

