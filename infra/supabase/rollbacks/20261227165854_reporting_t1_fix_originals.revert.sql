-- Rollback of the reporting ticket 1 migration, revision 2 (ticket1-migration-v2.sql).
--
-- DRAFT FOR REVIEW. Not applied anywhere. Not committed.
-- Proposed file name once approved:
--   infra/supabase/rollbacks/<timestamp>_reporting_t1_fix_originals.revert.sql
--
-- First rollback is not this file. Turn the reporting switch V2_REPAIR_HISTORY off and keep the
-- evidence rows. Run this only if the tables themselves must go. It deletes every frozen original
-- generation and every re-check result, and that history cannot be rebuilt: existing fixes get no
-- invented history, and page rows of old checks are not kept forever.
--
-- Drops fix_rechecks before fix_originals, because fix_rechecks references fix_originals.
-- Touches no other table. Every statement is re-runnable.

drop table if exists public.fix_rechecks;
drop table if exists public.fix_originals;

drop function if exists public.fix_rechecks_guard();
drop function if exists public.fix_originals_guard();
drop function if exists public.fix_url_lists_disjoint(text[], text[], text[], text[]);
drop function if exists public.fix_url_list_ok(text[]);
