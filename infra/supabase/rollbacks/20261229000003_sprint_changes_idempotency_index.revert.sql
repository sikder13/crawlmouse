-- Rollback for Sprint DB Change 2 (02_changes_idempotency_index.sql).
-- Refuses to run if any look-only changes (check_id IS NULL) exist, because restoring
-- changes_idempotency_uq (NULLS NOT DISTINCT) could fail or silently collide on them.


set local lock_timeout = '5s';

do $$
begin
  if exists (select 1 from public.changes where check_id is null) then
    raise exception 'rollback 02: public.changes contains rows with check_id IS NULL';
  end if;
end;
$$;

drop index if exists public.changes_look_idempotency_uq;
drop index if exists public.changes_check_idempotency_uq;

create unique index changes_idempotency_uq
  on public.changes (check_id, kind, subject, "where", ua, fix_id) nulls not distinct;

