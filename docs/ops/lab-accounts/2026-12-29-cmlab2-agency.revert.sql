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
-- Reverting SQL. This reverting SQL has not been run.
-- Any rollback requires the owner's personal approval.

-- NOT APPLIED. Reversal of the production Agency proposal for cmlab2.
-- Deletes only the internal Agency test account created for
-- nahlai.tech+cmlab2@gmail.com. Seats and sites on that account cascade.
-- Does not change cmlab2's personal Free account.
-- If users.default_account_id points at the deleted account, the foreign key sets it to null.

begin;
set local lock_timeout = '5s';

delete from public.accounts a
where a.kind = 'agency'
  and a.name = 'Internal Agency test'
  and a.internal = true
  and a.current_subscription_id = 'sub_internal_cmlab2_prod'
  and a.stripe_customer_id is null
  and exists (
    select 1
    from public.seats s
    join public.users u on u.id = s.user_id
    where s.account_id = a.id
      and s.role = 'owner'
      and u.email = 'nahlai.tech+cmlab2@gmail.com'
  );

commit;
