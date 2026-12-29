-- Operations record for the internal lab Agency test account (cmlab2).
-- The forward SQL was applied once on production (crawlmouse-prod)
-- at 2026-12-29 07:27:51 UTC (02:27 ET) by the owner's review.
-- DO NOT RUN AGAIN. The forward SQL must NOT be run again, because a second run
-- creates a second Agency account.
-- This is a one-off data change, not a migration. It is not recorded in
-- supabase_migrations.schema_migrations.
--
-- Read-back result after applying:
-- - One account named "Internal Agency test"; kind agency, tier agency, state agency,
--   internal true.
-- - Limits: 25 sites, 5 seats, 3 competitors.
-- - Placeholder subscription id: sub_internal_cmlab2_prod. No Stripe customer.
-- - One owner seat for cmlab2, active.
-- - Site: healthy.lab.crawlmouse.com.
-- - Personal Free account unchanged.
--
-- The original SQL below is preserved byte for byte as it was recorded for execution.
-- Its opening comment, "NOT APPLIED", dates from before the change was applied.
-- Forward change. The reverting SQL is in 2026-12-29-cmlab2-agency.revert.sql.

-- NOT APPLIED. Production proposal only, for Udaay to review.
-- Puts cmlab2 (nahlai.tech+cmlab2@gmail.com) on a second account of kind agency,
-- then sets that account to the Agency plan and marks it internal.
-- Leaves V2_AGENCY_SALES off. Creates no Stripe customer, subscription, or checkout.
-- Does not change cmlab2's existing personal Free account.
--
-- Schema checked on crawlmouse-staging, not on production.
-- accounts_subscription requires current_subscription_id when state = 'agency'.
-- The previous proposal said "no current_subscription_id". That would fail this check.
-- The placeholder below matches ^sub_ and is not a Stripe subscription.
-- Staging used the same pattern: sub_internal_cmlab2_staging.

begin;
set local lock_timeout = '5s';

do $$
declare
  v_user uuid;
  v_started jsonb;
  v_account uuid;
begin
  select id into v_user
  from public.users
  where email = 'nahlai.tech+cmlab2@gmail.com';

  if v_user is null then
    raise exception 'cmlab2 user not found';
  end if;

  v_started := public.start_agency_trial_account(
    v_user,
    'Internal Agency test',
    'healthy.lab.crawlmouse.com'
  );

  if coalesce(v_started ->> 'outcome', '') not in ('created', 'existing') then
    raise exception 'start_agency_trial_account outcome %', v_started;
  end if;

  v_account := (v_started ->> 'account_id')::uuid;

  update public.accounts
  set kind = 'agency',
      tier = 'agency',
      state = 'agency',
      internal = true,
      site_limit = 25,
      seat_limit = 5,
      competitor_limit = 3,
      current_subscription_id = 'sub_internal_cmlab2_prod',
      state_history = state_history || jsonb_build_array(jsonb_build_object(
        'state', 'agency',
        'since', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )),
      updated_at = now()
  where id = v_account
    and kind = 'agency'
    and stripe_customer_id is null;

  if not found then
    raise exception 'agency account % was not updated', v_account;
  end if;
end $$;

commit;
