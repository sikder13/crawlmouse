-- Revert the code that reads or writes incidents.seen_source first.
set local lock_timeout = '5s';

alter table public.incidents drop constraint if exists incidents_seen_source_check;
alter table public.incidents drop column if exists seen_source;
