-- Rollback for 20261225191753_raise_staged_persist_statement_timeout.
-- Resets statement_timeout and lock_timeout on the same ten functions.
-- Does not drop the functions.

alter function public.flush_check_chunk(uuid, text, integer) reset statement_timeout;
alter function public.flush_check_chunk(uuid, text, integer) reset lock_timeout;
alter function public.flush_check_row_slice(uuid, text, integer) reset statement_timeout;
alter function public.flush_check_row_slice(uuid, text, integer) reset lock_timeout;
alter function public.flush_check_column(uuid, text) reset statement_timeout;
alter function public.flush_check_column(uuid, text) reset lock_timeout;
alter function public.finish_staged_check(jsonb) reset statement_timeout;
alter function public.finish_staged_check(jsonb) reset lock_timeout;
alter function public.begin_staged_persist(jsonb) reset statement_timeout;
alter function public.begin_staged_persist(jsonb) reset lock_timeout;
alter function public.stage_check_rows(uuid, text, integer, jsonb) reset statement_timeout;
alter function public.stage_check_rows(uuid, text, integer, jsonb) reset lock_timeout;
alter function public.stage_check_text(uuid, text, integer, jsonb) reset statement_timeout;
alter function public.stage_check_text(uuid, text, integer, jsonb) reset lock_timeout;
alter function public.stage_check_row_slice(uuid, text, integer, integer, jsonb) reset statement_timeout;
alter function public.stage_check_row_slice(uuid, text, integer, integer, jsonb) reset lock_timeout;
alter function public.clear_staged_check(uuid) reset statement_timeout;
alter function public.clear_staged_check(uuid) reset lock_timeout;
alter function public.fail_check(uuid, text, text) reset statement_timeout;
alter function public.fail_check(uuid, text, text) reset lock_timeout;
