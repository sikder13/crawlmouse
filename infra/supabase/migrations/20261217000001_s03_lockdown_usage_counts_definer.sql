-- S-03 (#397): Lock down SECURITY DEFINER functions callable by any signed-in user.
--
-- Audit of all 128 SECURITY DEFINER functions in public, research and partitions on production
-- (crawlmouse-prod, ezspnfeyzwsisymytssm): 121 are already restricted to service_role/crawl_worker
-- only, and 7 are currently executable by authenticated:
--   1. public.usage_counts(uuid)        -> REVOKE from PUBLIC, anon, authenticated (0 app/RLS/job
--                                          callers; exposed whole-account usage counts to scoped
--                                          Agency seats via PostgREST RPC). service_role retained.
--   2. public.is_member(uuid)           -> Keep authenticated, service_role (7 RLS policies +
--                                          /api/seats/switch; enforces auth.uid() active seat).
--   3. public.is_member_for_site(uuid)  -> Keep authenticated, service_role (16 RLS policies +
--                                          11 session RPCs; enforces auth.uid() + seat_sites scope).
--   4. public.is_member_for_fix(uuid)   -> Keep authenticated, service_role (5 fix/report routes;
--                                          delegates to is_member_for_site(f.site_id)).
--   5. public.member_role(uuid)         -> Keep authenticated, service_role (4 RLS policies +
--                                          seat_may + 11 session RPCs; enforces auth.uid()).
--   6. public.member_covers_all(uuid)   -> Keep authenticated, service_role (seats_member_read RLS;
--                                          enforces auth.uid() + client_scope_all).
--   7. public.is_operator()             -> Keep authenticated, service_role (ops/operator.ts;
--                                          zero-arg check against operators.user_id = auth.uid()).
--
-- Re-runnable and idempotent. Nothing in auth and no cascade.
-- Revert: infra/supabase/rollbacks/20261217000001_s03_lockdown_usage_counts_definer.revert.sql.
-- Checks: infra/supabase/checks/06-client-functions.sql, 09-definer-search-path.sql.
-- Tests: apps/web/__tests__/security/definer-function-lockdown.test.ts.

revoke execute on function public.usage_counts(uuid) from public, anon, authenticated;

-- Explicitly enforce no PUBLIC or anon execute on the 6 intentionally user-facing helpers.
revoke execute on function public.is_member(uuid) from public, anon;
revoke execute on function public.is_member_for_site(uuid) from public, anon;
revoke execute on function public.is_member_for_fix(uuid) from public, anon;
revoke execute on function public.member_role(uuid) from public, anon;
revoke execute on function public.member_covers_all(uuid) from public, anon;
revoke execute on function public.is_operator() from public, anon;
