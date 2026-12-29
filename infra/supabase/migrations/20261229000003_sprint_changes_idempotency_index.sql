-- Sprint DB Change 2: Replace changes_idempotency_uq for check-backed and look-only events.
-- Prerequisite: Ticket 0b (makes check_id nullable, adds look_id and changes_check_or_look)
-- and Change 1 (public.looks).
-- Must be applied BEFORE any writer inserts a public.changes row with check_id IS NULL.
-- NOT APPLIED ANYWHERE.
-- Rollback: 02_changes_idempotency_index.rollback.sql.
--
-- Why: changes_idempotency_uq is (check_id, kind, subject, "where", ua, fix_id) NULLS NOT DISTINCT.
-- With NULLS NOT DISTINCT, two look-only events (check_id IS NULL) with the same kind/subject/where/ua/fix_id
-- would collide even across different looks or different sites.
-- Splitting into two partial unique indexes:
--   1. changes_check_idempotency_uq (where check_id is not null): preserves exact behavior for
--      _e2_write_collection_rows (which inserts check_id = p_check with ON CONFLICT DO NOTHING).
--   2. changes_look_idempotency_uq (where check_id is null and look_id is not null): deduplicates
--      retried look writes per look_id without colliding across looks or sites.


set local lock_timeout = '5s';

-- Real catalog name confirmed on staging (qfgkrnnjuiasahspavbc, pg_indexes).
-- Dropped without IF EXISTS so a renamed index stops the migration instead of leaving the old rule.
do $$
begin
  if to_regclass('public.changes_idempotency_uq') is not null then
    drop index public.changes_idempotency_uq;
  elsif to_regclass('public.changes_check_idempotency_uq') is null then
    raise exception 'Expected public.changes_idempotency_uq or public.changes_check_idempotency_uq to exist';
  end if;
end
$$;

create unique index if not exists changes_check_idempotency_uq
  on public.changes (check_id, kind, subject, "where", ua, fix_id) nulls not distinct
  where check_id is not null;

create unique index if not exists changes_look_idempotency_uq
  on public.changes (look_id, kind, subject, "where", ua, fix_id) nulls not distinct
  where check_id is null and look_id is not null;

