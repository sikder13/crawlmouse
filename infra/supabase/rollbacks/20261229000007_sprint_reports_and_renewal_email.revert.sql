-- Rollback for Sprint DB Change 6 (06_reports_and_renewal_email.sql).
-- Refuses to run if any proof_report rows or renewal_reminder sends exist.


set local lock_timeout = '5s';

do $$
begin
  if exists (
    select 1 from public.reports
     where kind = 'proof_report' or period_start is not null or period_end is not null) then
    raise exception 'rollback 06: public.reports contains proof_report or period rows';
  end if;
  if exists (select 1 from public.email_sends where kind = 'renewal_reminder') then
    raise exception 'rollback 06: public.email_sends contains renewal_reminder rows';
  end if;
end;
$$;

alter table public.email_sends drop constraint email_sends_kind_check;
alter table public.email_sends add constraint email_sends_kind_check check (
  kind in (
    'check_notify', 'fix_to_developer', 'trial_reminder',
    'email_change_confirm', 'email_change_notice', 'account_delete',
    'alert', 'weekly_summary', 'agency_plus_contact', 'seat_invite',
    'report_confirm', 'client_report', 'founder_event', 'founder_digest'));

revoke select (period_start, period_end) on public.reports from authenticated;

alter table public.reports drop constraint reports_covers_checks;
alter table public.reports add constraint reports_covers_checks check (
  cardinality(covers_check_ids) >= 1);

alter table public.reports drop constraint reports_kind_check;
alter table public.reports add constraint reports_kind_check check (
  kind in (
    'audit_pdf', 'compare', 'raw_export', 'public_link',
    'client_report', 'prospect_one_pager'));

alter table public.reports drop constraint if exists reports_period_pair;
alter table public.reports drop column if exists period_end;
alter table public.reports drop column if exists period_start;

