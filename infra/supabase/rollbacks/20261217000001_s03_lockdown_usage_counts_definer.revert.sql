-- Revert of infra/supabase/migrations/20261217000001_s03_lockdown_usage_counts_definer.sql:
-- restores authenticated EXECUTE on public.usage_counts(uuid), as 20261103000001 granted it.
-- The other 6 functions already had PUBLIC and anon revoked before this migration. Re-runnable.

grant execute on function public.usage_counts(uuid) to authenticated;
