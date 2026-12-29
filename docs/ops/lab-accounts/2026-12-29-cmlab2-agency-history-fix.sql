-- Operations record for the internal lab Agency test account (cmlab2).
-- Correction to the data change recorded in 2026-12-29-cmlab2-agency.sql.
-- The correction was applied once on production (crawlmouse-prod), on the owner's word,
-- at 2026-12-29 03:16 ET (08:16 UTC). It moved the second state_history entry
-- forward by one millisecond. DO NOT RUN THE CORRECTION AGAIN.
-- This is a one-off data change, not a migration. It is not recorded in
-- supabase_migrations.schema_migrations.
--
-- Cause: both state_history entries got now() in one transaction, which fails
-- the app's history_forward rule. In Postgres, now() is the transaction start time,
-- so both entries were stamped 2026-12-29T07:27:51.536Z.
-- Any future setup SQL must write each new history entry later than the previous one.
--
-- Read-back result after applying (2026-12-29):
-- - state_history: free at 07:27:51.536 UTC, then agency at 07:27:51.537 UTC.
-- - State, tier and kind are still agency.
-- - 0 of 35 accounts have a history that does not move forward.
-- This record does not verify whether the signed-in pages loaded after the correction.
--
-- The original SQL below is preserved byte for byte as it was recorded for execution.
-- Its opening comment dates from before the correction was applied.
-- Forward change. The reverting SQL is in 2026-12-29-cmlab2-agency-history-fix.revert.sql.

-- NOT APPLIED. Proposal only.
begin;
set local lock_timeout = '5s';
update public.accounts
set state_history = jsonb_set(state_history, '{1,since}', '"2026-12-29T07:27:51.537Z"'),
    updated_at = now()
where id = '6d377252-50ce-4355-86ee-80606cbf4af9'
  and name = 'Internal Agency test'
  and internal = true
  and current_subscription_id = 'sub_internal_cmlab2_prod'
  and state_history -> 1 ->> 'since' = '2026-12-29T07:27:51.536Z';
commit;
