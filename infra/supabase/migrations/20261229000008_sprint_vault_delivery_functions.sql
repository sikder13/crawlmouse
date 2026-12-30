-- Sprint DB Change 7: Server-only Vault functions for public.webhook_destinations and
-- public.client_alert_routes.
-- Prerequisites: 20261229000005_sprint_webhooks_and_deploy_hooks and
-- 20261229000006_sprint_agency_client_routing.
-- Additive. Prepared for review; not applied to staging or production.
-- Rollback: infra/supabase/rollbacks/20261229000008_sprint_vault_delivery_functions.revert.sql.
-- The server derives p_account from the verified session or from the delivery itself, checks the
-- caller's role, and checks webhook URLs (including DNS) before calling these functions.

set local lock_timeout = '5s';

-- Returns the lowercase host of an HTTPS webhook URL, or raises without echoing the URL.
create or replace function public.delivery_webhook_url_host(p_url text)
returns text
language plpgsql
immutable
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_authority text;
  v_host text;
  v_port text;
begin
  if p_url is null or pg_catalog.length(p_url) > 2048
     or pg_catalog.left(p_url, 8) <> 'https://'
     or p_url ~ '[[:space:][:cntrl:]]'
     or pg_catalog.strpos(p_url, pg_catalog.chr(92)) > 0 then
    raise exception 'webhook URL: not an accepted HTTPS URL' using errcode = '22023';
  end if;

  v_authority := substring(pg_catalog.substr(p_url, 9) from '^[^/?#]+');
  if v_authority is null or pg_catalog.strpos(v_authority, '@') > 0 then
    raise exception 'webhook URL: not an accepted HTTPS URL' using errcode = '22023';
  end if;
  v_host := pg_catalog.split_part(v_authority, ':', 1);
  if pg_catalog.strpos(v_authority, ':') > 0 then
    v_port := pg_catalog.substr(v_authority, pg_catalog.strpos(v_authority, ':') + 1);
    if v_port !~ '^[0-9]{1,5}$' then
      raise exception 'webhook URL: not an accepted HTTPS URL' using errcode = '22023';
    end if;
    if v_port::integer < 1 or v_port::integer > 65535 then
      raise exception 'webhook URL: not an accepted HTTPS URL' using errcode = '22023';
    end if;
  end if;

  v_host := pg_catalog.regexp_replace(pg_catalog.lower(v_host), '[.]+$', '');
  if pg_catalog.length(v_host) not between 1 and 253
     or v_host !~ '^[a-z0-9_-]+([.][a-z0-9_-]+)+$'
     or v_host ~ '^[0-9.]+$'
     or v_host like '%.localhost' or v_host like '%.local' or v_host like '%.internal'
     or v_host = 'home.arpa' or v_host like '%.home.arpa' then
    raise exception 'webhook URL: not an accepted HTTPS URL' using errcode = '22023';
  end if;
  return v_host;
end;
$$;

-- 1. Create or update the account-wide or per-site webhook with its Vault secrets.
-- Creating needs both p_url and p_signing_secret. On update, a null value keeps what is stored.
create or replace function public.save_webhook_destination(
  p_account uuid,
  p_site uuid,
  p_label text,
  p_url text default null,
  p_signing_secret text default null,
  p_enabled boolean default null,
  p_min_level text default null,
  p_include_recovery boolean default null,
  p_destination uuid default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_row public.webhook_destinations%rowtype;
  v_id uuid;
  v_host text;
  v_tier text;
  v_created boolean := false;
  v_signing_changed boolean := false;
  v_current text;
begin
  perform 1 from public.accounts a
   where a.id = p_account and a.deleted_at is null and a.deletion_confirmed_at is null
     for no key update;
  if not found then
    raise exception 'webhook destination: not found' using errcode = 'P0002';
  end if;

  if p_site is not null then
    perform 1 from public.sites s
     where s.id = p_site and s.account_id = p_account and s.removed_at is null
       for share;
    if not found then
      raise exception 'webhook destination: not found' using errcode = 'P0002';
    end if;
  end if;

  select d.* into v_row
    from public.webhook_destinations d
   where d.account_id = p_account and d.site_id is not distinct from p_site
     for update;

  if p_destination is not null and (v_row.id is null or v_row.id <> p_destination) then
    raise exception 'webhook destination: not found' using errcode = 'P0002';
  end if;

  v_tier := public.account_effective_tier(p_account, pg_catalog.now());
  if v_tier is null or v_tier not in ('pro', 'agency') then
    raise exception 'webhook destination: outgoing webhooks require a paid plan' using errcode = '23514';
  end if;

  if p_label is null or pg_catalog.length(p_label) not between 1 and 120 then
    raise exception 'webhook destination: invalid label' using errcode = '22023';
  end if;
  if p_min_level is not null and p_min_level not in ('urgent', 'worth_knowing', 'for_the_record') then
    raise exception 'webhook destination: invalid level' using errcode = '22023';
  end if;
  if p_url is not null then
    v_host := public.delivery_webhook_url_host(p_url);
  end if;
  if p_signing_secret is not null
     and (pg_catalog.length(p_signing_secret) not between 32 and 512
          or p_signing_secret ~ '[[:space:][:cntrl:]]') then
    raise exception 'webhook destination: invalid signing secret' using errcode = '22023';
  end if;

  if v_row.id is null then
    if p_url is null or p_signing_secret is null then
      raise exception 'webhook destination: creating needs a URL and a signing secret' using errcode = '22023';
    end if;
    v_id := pg_catalog.gen_random_uuid();
    insert into public.webhook_destinations
      (id, account_id, site_id, label, url_vault_secret_id, signing_vault_secret_id,
       url_host, url_last4, enabled, min_level, include_recovery)
    values
      (v_id, p_account, p_site, p_label,
       vault.create_secret(p_url, 'webhook_url:' || v_id::text, ''),
       vault.create_secret(p_signing_secret, 'webhook_signing:' || v_id::text, ''),
       v_host, pg_catalog.right(p_url, 4), coalesce(p_enabled, true),
       coalesce(p_min_level, 'worth_knowing'), coalesce(p_include_recovery, true))
    returning * into v_row;
    v_created := true;
    v_signing_changed := true;
  else
    perform 1 from vault.secrets s
     where s.id = v_row.url_vault_secret_id and s.name = 'webhook_url:' || v_row.id::text;
    if not found then
      raise exception 'webhook destination: stored secret unavailable' using errcode = 'XX000';
    end if;
    select s.decrypted_secret into v_current from vault.decrypted_secrets s
     where s.id = v_row.signing_vault_secret_id and s.name = 'webhook_signing:' || v_row.id::text;
    if v_current is null then
      raise exception 'webhook destination: stored secret unavailable' using errcode = 'XX000';
    end if;

    if p_url is not null then
      perform vault.update_secret(v_row.url_vault_secret_id, p_url);
    end if;
    if p_signing_secret is not null and p_signing_secret <> v_current then
      perform vault.update_secret(v_row.signing_vault_secret_id, p_signing_secret);
      v_signing_changed := true;
    end if;

    update public.webhook_destinations d
       set label = p_label,
           url_host = coalesce(v_host, d.url_host),
           url_last4 = case when p_url is null then d.url_last4 else pg_catalog.right(p_url, 4) end,
           enabled = coalesce(p_enabled, d.enabled),
           min_level = coalesce(p_min_level, d.min_level),
           include_recovery = coalesce(p_include_recovery, d.include_recovery),
           updated_at = pg_catalog.now()
     where d.id = v_row.id and d.account_id = p_account
    returning * into v_row;
  end if;

  return pg_catalog.jsonb_build_object(
    'id', v_row.id, 'site_id', v_row.site_id, 'label', v_row.label,
    'url_host', v_row.url_host, 'url_last4', v_row.url_last4,
    'enabled', v_row.enabled, 'min_level', v_row.min_level,
    'include_recovery', v_row.include_recovery,
    'created', v_created, 'signing_changed', v_signing_changed);
end;
$$;

-- 2. Replace the signing secret at once. The previous secret stops being used immediately.
create or replace function public.rotate_webhook_signing_secret(
  p_account uuid,
  p_destination uuid,
  p_new_signing_secret text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_row public.webhook_destinations%rowtype;
  v_tier text;
  v_current text;
begin
  perform 1 from public.accounts a
   where a.id = p_account and a.deleted_at is null and a.deletion_confirmed_at is null
     for no key update;
  if not found then
    raise exception 'webhook destination: not found' using errcode = 'P0002';
  end if;

  select d.* into v_row from public.webhook_destinations d
   where d.id = p_destination and d.account_id = p_account
     for update;
  if not found then
    raise exception 'webhook destination: not found' using errcode = 'P0002';
  end if;
  if v_row.site_id is not null and not exists (
       select 1 from public.sites s
        where s.id = v_row.site_id and s.account_id = p_account and s.removed_at is null) then
    raise exception 'webhook destination: not found' using errcode = 'P0002';
  end if;

  v_tier := public.account_effective_tier(p_account, pg_catalog.now());
  if v_tier is null or v_tier not in ('pro', 'agency') then
    raise exception 'webhook destination: outgoing webhooks require a paid plan' using errcode = '23514';
  end if;
  if p_new_signing_secret is null
     or pg_catalog.length(p_new_signing_secret) not between 32 and 512
     or p_new_signing_secret ~ '[[:space:][:cntrl:]]' then
    raise exception 'webhook destination: invalid signing secret' using errcode = '22023';
  end if;

  select s.decrypted_secret into v_current from vault.decrypted_secrets s
   where s.id = v_row.signing_vault_secret_id and s.name = 'webhook_signing:' || v_row.id::text;
  if v_current is null then
    raise exception 'webhook destination: stored secret unavailable' using errcode = 'XX000';
  end if;
  if v_current = p_new_signing_secret then
    raise exception 'webhook destination: the new signing secret must differ' using errcode = '22023';
  end if;

  perform vault.update_secret(v_row.signing_vault_secret_id, p_new_signing_secret);
  update public.webhook_destinations d
     set updated_at = pg_catalog.now()
   where d.id = v_row.id and d.account_id = p_account;

  return pg_catalog.jsonb_build_object('id', v_row.id, 'rotated', true);
end;
$$;

-- 3. Read for one sending attempt.
-- With p_destination: exactly that destination (a test send or a client route).
-- Without it: the enabled per-site destination, then the enabled account-wide default.
-- No row when the account, site or destination cannot receive anything.
create or replace function public.read_webhook_destination_for_sending(
  p_account uuid,
  p_site uuid default null,
  p_destination uuid default null)
returns table (
  destination_id uuid,
  account_id uuid,
  site_id uuid,
  label text,
  webhook_url text,
  signing_secret text,
  min_level text,
  include_recovery boolean)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  return query
  select d.id, d.account_id, d.site_id, d.label,
         u.decrypted_secret, k.decrypted_secret, d.min_level, d.include_recovery
    from public.webhook_destinations d
    join public.accounts a on a.id = d.account_id
    join vault.decrypted_secrets u
      on u.id = d.url_vault_secret_id and u.name = 'webhook_url:' || d.id::text
    join vault.decrypted_secrets k
      on k.id = d.signing_vault_secret_id and k.name = 'webhook_signing:' || d.id::text
   where d.id = (
         select c.id
           from public.webhook_destinations c
          where c.account_id = p_account
            and c.enabled
            and case
                  when p_destination is not null then
                    c.id = p_destination
                    and (p_site is null or c.site_id is null or c.site_id = p_site)
                  else
                    (c.site_id is null or c.site_id = p_site)
                end
          order by (c.site_id is not null) desc
          limit 1)
     and d.account_id = p_account
     and a.deleted_at is null and a.deletion_confirmed_at is null
     and public.account_effective_tier(p_account, pg_catalog.now()) in ('pro', 'agency')
     and (p_site is null or exists (
           select 1 from public.sites s
            where s.id = p_site and s.account_id = p_account and s.removed_at is null))
     and (d.site_id is null or exists (
           select 1 from public.sites s
            where s.id = d.site_id and s.account_id = p_account and s.removed_at is null))
     and u.decrypted_secret is not null
     and k.decrypted_secret is not null;
end;
$$;

-- 4. Piece 4: create or update a client route and its Slack secret together.
-- Exactly one of p_site or p_client_label names the route.
-- A null p_slack_url keeps the stored Slack secret. p_clear_slack removes it.
create or replace function public.save_client_alert_route(
  p_account uuid,
  p_site uuid,
  p_client_label text,
  p_slack_url text default null,
  p_slack_channel_label text default null,
  p_clear_slack boolean default false,
  p_enabled boolean default null,
  p_min_level text default null,
  p_email_recipients text[] default null,
  p_webhook_destination_id uuid default null,
  p_clear_webhook boolean default false,
  p_route uuid default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_row public.client_alert_routes%rowtype;
  v_id uuid;
  v_key text;
  v_label text;
  v_secret uuid;
  v_last4 text;
  v_channel text;
  v_created boolean := false;
begin
  perform 1 from public.accounts a
   where a.id = p_account and a.deleted_at is null and a.deletion_confirmed_at is null
     for no key update;
  if not found then
    raise exception 'client alert route: not found' using errcode = 'P0002';
  end if;

  if p_route is not null and not exists (
       select 1 from public.client_alert_routes r
        where r.id = p_route and r.account_id = p_account) then
    raise exception 'client alert route: not found' using errcode = 'P0002';
  end if;

  if ((p_site is not null)::integer + (p_client_label is not null)::integer) <> 1 then
    raise exception 'client alert route: name exactly one site or client' using errcode = '22023';
  end if;

  if p_site is not null then
    perform 1 from public.sites s
     where s.id = p_site and s.account_id = p_account and s.removed_at is null
       for share;
    if not found then
      raise exception 'client alert route: not found' using errcode = 'P0002';
    end if;
  else
    v_label := pg_catalog.btrim(p_client_label);
    v_key := pg_catalog.lower(v_label);
    if pg_catalog.length(v_label) not between 1 and 120
       or pg_catalog.length(v_key) not between 1 and 120 then
      raise exception 'client alert route: invalid client' using errcode = '22023';
    end if;
    if not exists (
         select 1 from public.sites s
          where s.account_id = p_account and s.removed_at is null
            and pg_catalog.lower(pg_catalog.btrim(s.client_name)) = v_key) then
      raise exception 'client alert route: not found' using errcode = 'P0002';
    end if;
  end if;

  select r.* into v_row from public.client_alert_routes r
   where r.account_id = p_account
     and ((p_site is not null and r.site_id = p_site)
          or (p_site is null and r.client_key = v_key))
     for update;
  if p_route is not null and (v_row.id is null or v_row.id <> p_route) then
    raise exception 'client alert route: not found' using errcode = 'P0002';
  end if;

  if p_webhook_destination_id is not null then
    perform 1 from public.webhook_destinations d
     where d.id = p_webhook_destination_id and d.account_id = p_account
       for share;
    if not found then
      raise exception 'client alert route: not found' using errcode = 'P0002';
    end if;
  end if;

  if public.account_effective_tier(p_account, pg_catalog.now()) is distinct from 'agency' then
    raise exception 'client alert route: per-client routing requires Agency tier' using errcode = '23514';
  end if;

  if p_clear_slack is null or p_clear_webhook is null
     or (p_clear_slack and (p_slack_url is not null or p_slack_channel_label is not null))
     or (p_clear_webhook and p_webhook_destination_id is not null) then
    raise exception 'client alert route: conflicting changes' using errcode = '22023';
  end if;
  if p_slack_url is not null then
    if pg_catalog.length(p_slack_url) > 500
       or p_slack_url !~ '^https://hooks[.]slack[.]com/services/[A-Za-z0-9_/-]+$' then
      raise exception 'client alert route: not a Slack incoming-webhook URL' using errcode = '22023';
    end if;
  end if;
  if p_slack_channel_label is not null
     and pg_catalog.length(p_slack_channel_label) not between 1 and 80 then
    raise exception 'client alert route: invalid Slack channel label' using errcode = '22023';
  end if;
  if p_min_level is not null and p_min_level not in ('urgent', 'worth_knowing', 'for_the_record') then
    raise exception 'client alert route: invalid level' using errcode = '22023';
  end if;
  if p_email_recipients is not null and (
       pg_catalog.cardinality(p_email_recipients) > 10
       or coalesce(pg_catalog.array_ndims(p_email_recipients), 1) <> 1
       or exists (select 1 from pg_catalog.unnest(p_email_recipients) e(v)
                   where e.v is null or pg_catalog.length(e.v) not between 1 and 254)) then
    raise exception 'client alert route: invalid email recipients' using errcode = '22023';
  end if;

  v_id := coalesce(v_row.id, pg_catalog.gen_random_uuid());
  v_secret := v_row.slack_vault_secret_id;
  v_last4 := v_row.slack_last4;
  v_channel := v_row.slack_channel_label;

  if v_secret is not null and not exists (
       select 1 from vault.secrets s
        where s.id = v_secret and s.name = 'client_slack_webhook:' || v_id::text) then
    raise exception 'client alert route: stored secret unavailable' using errcode = 'XX000';
  end if;

  if p_clear_slack then
    v_secret := null;
    v_last4 := null;
    v_channel := null;
  elsif p_slack_url is not null then
    if v_secret is null then
      v_secret := vault.create_secret(p_slack_url, 'client_slack_webhook:' || v_id::text, '');
    else
      perform vault.update_secret(v_secret, p_slack_url);
    end if;
    v_last4 := pg_catalog.right(p_slack_url, 4);
  end if;

  if p_slack_channel_label is not null then
    if v_secret is null then
      raise exception 'client alert route: a Slack channel label needs a Slack URL' using errcode = '22023';
    end if;
    v_channel := p_slack_channel_label;
  end if;

  if v_row.id is null then
    insert into public.client_alert_routes
      (id, account_id, site_id, client_key, client_label, enabled, min_level,
       email_recipients, slack_vault_secret_id, slack_last4, slack_channel_label,
       webhook_destination_id)
    values
      (v_id, p_account, p_site, v_key, v_label, coalesce(p_enabled, true),
       coalesce(p_min_level, 'worth_knowing'), coalesce(p_email_recipients, '{}'::text[]),
       v_secret, v_last4, v_channel, p_webhook_destination_id)
    returning * into v_row;
    v_created := true;
  else
    update public.client_alert_routes r
       set client_label = coalesce(v_label, r.client_label),
           enabled = coalesce(p_enabled, r.enabled),
           min_level = coalesce(p_min_level, r.min_level),
           email_recipients = coalesce(p_email_recipients, r.email_recipients),
           slack_vault_secret_id = v_secret,
           slack_last4 = v_last4,
           slack_channel_label = v_channel,
           webhook_destination_id = case when p_clear_webhook then null
                                         else coalesce(p_webhook_destination_id, r.webhook_destination_id) end,
           updated_at = pg_catalog.now()
     where r.id = v_row.id and r.account_id = p_account;

    if p_clear_slack and v_row.slack_vault_secret_id is not null then
      delete from vault.secrets s where s.id = v_row.slack_vault_secret_id;
    end if;

    select r.* into v_row from public.client_alert_routes r
     where r.id = v_id and r.account_id = p_account;
  end if;

  return pg_catalog.jsonb_build_object(
    'id', v_row.id, 'site_id', v_row.site_id, 'client_key', v_row.client_key,
    'client_label', v_row.client_label, 'enabled', v_row.enabled,
    'min_level', v_row.min_level, 'slack_last4', v_row.slack_last4,
    'slack_channel_label', v_row.slack_channel_label,
    'webhook_destination_id', v_row.webhook_destination_id, 'created', v_created);
end;
$$;

-- 5. Read the client Slack URL for one sending attempt.
-- The enabled site route comes first, then the enabled client-group route.
-- The chosen route decides; if it has no Slack URL, no row is returned.
-- No row means the sender uses the account default, as p_site is still checked by that sender.
create or replace function public.read_client_slack_for_sending(
  p_account uuid,
  p_site uuid)
returns table (
  route_id uuid,
  account_id uuid,
  site_id uuid,
  slack_url text,
  slack_channel_label text,
  min_level text)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  return query
  with chosen as (
    select r.*
      from public.client_alert_routes r
      join public.sites s on s.account_id = r.account_id
      join public.accounts a on a.id = r.account_id
     where r.account_id = p_account
       and s.id = p_site and s.removed_at is null
       and r.enabled
       and (r.site_id = s.id
            or r.client_key = pg_catalog.lower(pg_catalog.btrim(s.client_name)))
       and a.deleted_at is null and a.deletion_confirmed_at is null
       and public.account_effective_tier(p_account, pg_catalog.now()) = 'agency'
     order by (r.site_id is not null) desc
     limit 1)
  select c.id, c.account_id, p_site, v.decrypted_secret, c.slack_channel_label, c.min_level
    from chosen c
    join vault.decrypted_secrets v
      on v.id = c.slack_vault_secret_id and v.name = 'client_slack_webhook:' || c.id::text
   where v.decrypted_secret is not null;
end;
$$;

alter function public.delivery_webhook_url_host(text) owner to postgres;
alter function public.save_webhook_destination(uuid, uuid, text, text, text, boolean, text, boolean, uuid) owner to postgres;
alter function public.rotate_webhook_signing_secret(uuid, uuid, text) owner to postgres;
alter function public.read_webhook_destination_for_sending(uuid, uuid, uuid) owner to postgres;
alter function public.save_client_alert_route(uuid, uuid, text, text, text, boolean, boolean, text, text[], uuid, boolean, uuid) owner to postgres;
alter function public.read_client_slack_for_sending(uuid, uuid) owner to postgres;

revoke all on function public.delivery_webhook_url_host(text) from public, anon, authenticated, service_role;
revoke all on function public.save_webhook_destination(uuid, uuid, text, text, text, boolean, text, boolean, uuid) from public, anon, authenticated, service_role;
revoke all on function public.rotate_webhook_signing_secret(uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.read_webhook_destination_for_sending(uuid, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.save_client_alert_route(uuid, uuid, text, text, text, boolean, boolean, text, text[], uuid, boolean, uuid) from public, anon, authenticated, service_role;
revoke all on function public.read_client_slack_for_sending(uuid, uuid) from public, anon, authenticated, service_role;

-- Remove any other grant that default privileges may have given these new functions.
do $$
declare
  g record;
begin
  for g in
    select p.oid::regprocedure as fn, r.rolname
      from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      cross join lateral pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) x
      join pg_catalog.pg_roles r on r.oid = x.grantee
     where n.nspname = 'public'
       and p.proname in ('delivery_webhook_url_host', 'save_webhook_destination',
                         'rotate_webhook_signing_secret', 'read_webhook_destination_for_sending',
                         'save_client_alert_route', 'read_client_slack_for_sending')
       and r.rolname <> 'postgres'
  loop
    execute pg_catalog.format('revoke all on function %s from %I', g.fn, g.rolname);
  end loop;
end;
$$;

grant execute on function public.save_webhook_destination(uuid, uuid, text, text, text, boolean, text, boolean, uuid) to service_role;
grant execute on function public.rotate_webhook_signing_secret(uuid, uuid, text) to service_role;
grant execute on function public.read_webhook_destination_for_sending(uuid, uuid, uuid) to service_role;
grant execute on function public.save_client_alert_route(uuid, uuid, text, text, text, boolean, boolean, text, text[], uuid, boolean, uuid) to service_role;
grant execute on function public.read_client_slack_for_sending(uuid, uuid) to service_role;

notify pgrst, 'reload schema';
