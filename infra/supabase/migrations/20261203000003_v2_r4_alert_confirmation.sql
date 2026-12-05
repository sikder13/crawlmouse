-- Owner rule R4, increment 2: each alert_events row records how its rule stood with the alert's second
-- read (apps/web/lib/v2/monitor/confirm.ts). A sent row may not carry a reason (migration 028,
-- alert_events_reason), so "sent, seen once, not confirmed" needed a column of its own.
--
--   confirmation   null              before R4, or a caller that gives none
--                  'not_needed'      no change of the rule waited for a second read
--                  'confirmed'       a second read agreed; confirmed_at is when
--                  'unconfirmed_sent' no read could be taken twice; sent, marked seen once
--                  'unconfirmed_held' a second read disagreed with every change; not sent (status suppressed)
--
-- record_alert_delivery reads it per rule, from keys of each element of p.rules: migration 028's
-- function checks the top-level keys of p and reads only rule_id and change_ids of an element, so
-- the app may send these keys before this file is applied, and they are dropped until it is.
-- Existing rows keep null in both columns. No backfill.

alter table public.alert_events add column if not exists confirmation text;
alter table public.alert_events add column if not exists confirmed_at timestamptz;
grant select (confirmation, confirmed_at) on public.alert_events to authenticated;
alter table public.alert_events drop constraint if exists alert_events_confirmation;
-- coalesce, so a null confirmation compares false rather than null (a check passes on null).
alter table public.alert_events add constraint alert_events_confirmation check (
  (confirmation is null and confirmed_at is null)
  or (coalesce(confirmation, '') = 'confirmed' and confirmed_at is not null)
  or (coalesce(confirmation, '') in ('not_needed', 'unconfirmed_sent') and confirmed_at is null)
  or (coalesce(confirmation, '') = 'unconfirmed_held' and confirmed_at is null and status = 'suppressed'));

create or replace function public.record_alert_delivery(p jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_keys constant text[] := array['check_id', 'site_id', 'channel', 'status', 'reason',
                                  'destination_hash', 'provider_message_id', 'slack_channel', 'sent_at',
                                  'rules'];
  v_given text[];
  v_check uuid;
  v_site uuid;
  v_account uuid;
  v_channel text;
  v_status text;
  v_at timestamptz;
  v_rule jsonb;
  v_changes uuid[];
  v_all uuid[] := '{}';
  v_conf text;
  v_conf_at timestamptz;
begin
  if pg_catalog.jsonb_typeof(p) is distinct from 'object' then
    raise exception 'record_alert_delivery: p is not an object' using errcode = '22023';
  end if;
  v_given := array(select pg_catalog.jsonb_object_keys(p));
  if not (v_given @> v_keys and v_given <@ v_keys)
     or pg_catalog.jsonb_typeof(p -> 'rules') is distinct from 'array'
     or pg_catalog.jsonb_array_length(p -> 'rules') = 0 then
    raise exception 'record_alert_delivery: p is not a delivery' using errcode = '22023';
  end if;
  v_check := (p ->> 'check_id')::uuid;
  v_site := (p ->> 'site_id')::uuid;
  v_channel := p ->> 'channel';
  v_status := p ->> 'status';
  v_at := (p ->> 'sent_at')::timestamptz;
  select s.account_id into v_account from public.sites s where s.id = v_site;
  if v_account is null
     or not exists (select 1 from public.checks c where c.id = v_check and c.site_id = v_site) then
    raise exception 'record_alert_delivery: no check % of a kept site %', v_check, v_site
      using errcode = '22023';
  end if;

  for v_rule in select * from pg_catalog.jsonb_array_elements(p -> 'rules') loop
    v_changes := array(select pg_catalog.jsonb_array_elements_text(v_rule -> 'change_ids')::uuid);
    if not exists (select 1 from public.alert_rules r
                    where r.id = (v_rule ->> 'rule_id')::uuid and r.account_id = v_account
                      and (r.site_id is null or r.site_id = v_site))
       or exists (select 1 from unnest(v_changes) c(id)
                   where not exists (select 1 from public.changes x
                                      where x.id = c.id and x.check_id = v_check and x.site_id = v_site)) then
      raise exception 'record_alert_delivery: a rule or change is not this check''s' using errcode = '22023';
    end if;
    -- Owner rule R4: the rule's standing with the alert's second read, when the caller gives one.
    v_conf := v_rule ->> 'confirmation';
    v_conf_at := (v_rule ->> 'confirmed_at')::timestamptz;
    -- coalesce, so a null v_conf compares false rather than null, which `if not` would let through.
    if not ((v_conf is null and v_conf_at is null)
            or (coalesce(v_conf, '') = 'confirmed' and v_conf_at is not null)
            or (coalesce(v_conf, '') in ('not_needed', 'unconfirmed_sent') and v_conf_at is null)
            or (coalesce(v_conf, '') = 'unconfirmed_held' and v_conf_at is null
                and v_status = 'suppressed')) then
      raise exception 'record_alert_delivery: a rule''s confirmation is not one it can have' using errcode = '22023';
    end if;
    insert into public.alert_events as e (rule_id, site_id, check_id, change_ids, channel,
                                          destination_hash, provider_message_id, status, reason, sent_at,
                                          confirmation, confirmed_at)
    values ((v_rule ->> 'rule_id')::uuid, v_site, v_check, v_changes, v_channel,
            p ->> 'destination_hash', p ->> 'provider_message_id', v_status, p ->> 'reason', v_at,
            v_conf, v_conf_at)
    on conflict (check_id, rule_id, channel) do update
      set change_ids = excluded.change_ids, destination_hash = excluded.destination_hash,
          provider_message_id = excluded.provider_message_id, status = excluded.status,
          reason = excluded.reason, sent_at = excluded.sent_at,
          confirmation = excluded.confirmation, confirmed_at = excluded.confirmed_at;
    v_all := v_all || v_changes;
  end loop;

  if v_status = 'sent' then
    update public.alert_rules r
       set last_fired_at = v_at, last_fired_check_id = v_check
     where r.id in (select (x ->> 'rule_id')::uuid from pg_catalog.jsonb_array_elements(p -> 'rules') x)
       and (r.last_fired_at is null or r.last_fired_at <= v_at);
    update public.changes c
       set notified = pg_catalog.jsonb_build_object(
             'channels', (select pg_catalog.jsonb_agg(ch order by ch)
                            from (select distinct ch
                                    from pg_catalog.jsonb_array_elements_text(
                                           coalesce(c.notified -> 'channels', '[]'::jsonb)
                                           || pg_catalog.to_jsonb(v_channel)) ch) d),
             'slack_channel', coalesce(nullif(c.notified -> 'slack_channel', 'null'::jsonb),
                                       case when v_channel = 'slack' then p -> 'slack_channel' end,
                                       'null'::jsonb),
             'sent_at', coalesce(c.notified -> 'sent_at', pg_catalog.to_jsonb(
                          pg_catalog.to_char(v_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))))
     where c.id = any (v_all) and c.check_id = v_check;
  end if;
end;
$$;

