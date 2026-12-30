-- Sprint DB Change 6: Proof report kind on public.reports and yearly renewal_reminder kind on public.email_sends.
-- Independent of Changes 1-5; listed as Change 6 so the whole sprint set applies in one sequence.
-- Additive. NOT APPLIED ANYWHERE.
-- Rollback: 06_reports_and_renewal_email.rollback.sql.


set local lock_timeout = '5s';

-- 1. Allow Reports v1 proof report built from the shared record (changes + incidents + fix_originals/fix_rechecks).
-- Real catalog constraint names confirmed on staging (qfgkrnnjuiasahspavbc):
--   reports_kind_check, reports_covers_checks.
alter table public.reports add column if not exists period_start timestamptz;
alter table public.reports add column if not exists period_end timestamptz;

alter table public.reports drop constraint if exists reports_period_pair;
alter table public.reports add constraint reports_period_pair check (
  (period_start is null) = (period_end is null)
  and (period_start is null or period_end >= period_start));

alter table public.reports drop constraint reports_kind_check;
alter table public.reports add constraint reports_kind_check check (
  kind in (
    'audit_pdf', 'compare', 'raw_export', 'public_link',
    'client_report', 'prospect_one_pager', 'proof_report'));

-- A proof_report covering a monitoring period may cite zero full checks if only looks ran in that window.
alter table public.reports drop constraint reports_covers_checks;
alter table public.reports add constraint reports_covers_checks check (
  cardinality(covers_check_ids) >= 1
  or (kind = 'proof_report' and period_start is not null));

grant select (period_start, period_end) on public.reports to authenticated;

-- 2. Allow yearly renewal reminder email in public.email_sends (deduplicated by email_sends.idempotency_key).
-- Real catalog constraint name confirmed on staging (qfgkrnnjuiasahspavbc): email_sends_kind_check.
alter table public.email_sends drop constraint email_sends_kind_check;
alter table public.email_sends add constraint email_sends_kind_check check (
  kind in (
    'check_notify', 'fix_to_developer', 'trial_reminder',
    'email_change_confirm', 'email_change_notice', 'account_delete',
    'alert', 'weekly_summary', 'agency_plus_contact', 'seat_invite',
    'report_confirm', 'client_report', 'founder_event', 'founder_digest',
    'renewal_reminder'));

