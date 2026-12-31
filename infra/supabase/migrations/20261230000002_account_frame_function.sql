-- The signed-in account frame in one call: public.account_frame(p_chosen).
-- Prerequisites: 20261112000002_v2_027b_account (member_role) and 20261118000001_v2_037_card_grant.
-- Additive: one function, and no table, column, policy, table grant or row is changed.
-- Prepared for review; not applied to staging or production.
-- Rollback: infra/supabase/rollbacks/20261230000002_account_frame_function.revert.sql.
--
-- It returns what the caller's own session already selects one table at a time (viewer-read.ts,
-- dataset.ts and settings-dataset.ts in apps/web/lib/v2/account), with the same columns and filters.
-- SECURITY INVOKER: row security and the column grants of the caller decide every read, as they do
-- for those selects. A column the caller may not read (accounts.card_last4 is one) would fail the
-- whole call, so none is named here.
--
-- Which account: p_chosen when the caller holds an active seat on it, else the account of their only
-- active seat. A caller with several seats and no such choice gets their seats alone: the app picks
-- (seat-pick.ts, which needs a column no session reads) and calls again with its pick.

set local lock_timeout = '5s';

create or replace function public.account_frame(p_chosen uuid default null)
returns jsonb
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_seats jsonb;
  v_accounts uuid[];
  v_account uuid;
  v_row jsonb;
begin
  select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(s)), pg_catalog.array_agg(s.account_id)
    into v_seats, v_accounts
    from (select id, account_id, role, theme
            from public.seats
           where user_id = v_user and status = 'active') s;

  -- No seat: nothing else is read.
  if v_seats is null then
    return pg_catalog.jsonb_build_object('seats', '[]'::jsonb, 'account', null);
  end if;

  if p_chosen = any (v_accounts) then
    v_account := p_chosen;
  elsif pg_catalog.cardinality(v_accounts) = 1 then
    v_account := v_accounts[1];
  end if;

  if v_account is not null then
    select pg_catalog.to_jsonb(a) into v_row
      from (select id, kind, name, state, tier, past_due_tier, past_due_since, trial_variant,
                   trial_ends_at, trial_used_at, timezone, seat_limit, site_limit, competitor_limit,
                   state_history, email_change_notes, email_trial_reminder, current_subscription_id
              from public.accounts
             where id = v_account and deleted_at is null) a;
  end if;

  -- No account chosen, or it is not there for this caller: their seats alone.
  if v_row is null then
    return pg_catalog.jsonb_build_object('seats', v_seats, 'account', null);
  end if;

  return pg_catalog.jsonb_build_object(
    'seats', v_seats,
    'account', v_row,
    'member_role', public.member_role(v_account),
    'account_seats', (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(s)), '[]'::jsonb)
        from (select id, account_id, user_id, invited_email, name, role, status, alert_channels,
                     theme, created_at, accepted_at, client_scope_all
                from public.seats
               where account_id = v_account and not (status = 'removed')) s),
    'seat_sites', (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(x)), '[]'::jsonb)
        from (select seat_id, site_id
                from public.seat_sites
               where account_id = v_account) x),
    'site_ids', (
      select coalesce(pg_catalog.jsonb_agg(t.id), '[]'::jsonb)
        from public.sites t
       where t.account_id = v_account and t.removed_at is null),
    'alert_rules', (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r)), '[]'::jsonb)
        from (select id, account_id, site_id, kind, enabled, threshold_points, channels,
                     last_fired_at, last_fired_check_id
                from public.alert_rules
               where account_id = v_account and site_id is null) r),
    'subscription', (
      select pg_catalog.to_jsonb(b)
        from (select id, status, interval, current_period_end, cancel_at_period_end
                from public.subscriptions
               where id = v_row ->> 'current_subscription_id') b));
end;
$$;

comment on function public.account_frame(uuid) is
  'The caller''s active seats and, for the account they act in, the rows their own session may read '
  'of it: SECURITY INVOKER, so row security and column grants decide. apps/web/lib/v2/account/frame.ts';

alter function public.account_frame(uuid) owner to postgres;

revoke all on function public.account_frame(uuid) from public, anon, authenticated, service_role;
grant execute on function public.account_frame(uuid) to authenticated;

notify pgrst, 'reload schema';
