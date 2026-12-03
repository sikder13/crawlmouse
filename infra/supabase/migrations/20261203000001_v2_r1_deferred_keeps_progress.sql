-- v2 R1: a check that is waiting to resume keeps its progress and its start time.
--
-- R1 defers a check that ran out of time, or that a site asked to slow down, and resumes it later
-- by itself. While it waits, its page shows what finished, labelled partial, with the time the rest
-- resumes. Two rules stood in the way:
--   - checks_progress allowed progress only while running, so a deferred row lost it;
--   - checks_not_started forbade started_at on a deferred check, so it lost its start time too.
--
-- The new rules:
--   - checks_progress: a running check has progress. A deferred check may keep it, and when it does,
--     it has started. No other status has progress.
--   - checks_not_started: a queued check has not started. A deferred check may have.
--
-- Constraints only: no row changes, no function or RPC changes. Claiming stays queued-only; the
-- running/deferred flips are direct updates. Every row stored under the old rules passes the new.
alter table public.checks drop constraint checks_progress;
alter table public.checks add constraint checks_progress check (
  case status
    when 'running' then progress is not null
    when 'deferred' then progress is null or started_at is not null
    else progress is null
  end);

alter table public.checks drop constraint checks_not_started;
alter table public.checks add constraint checks_not_started check (
  status <> 'queued' or started_at is null);
