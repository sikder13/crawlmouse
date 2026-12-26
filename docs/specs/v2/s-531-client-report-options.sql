-- S-531 (issue #531): per-client report options and an account's report templates.
--
-- PROPOSED, NOT APPLIED. This file is outside infra/supabase/migrations, so no workflow reads it.
-- The owner approves it, moves it there under a migration name with its rollback (at the foot of
-- this file), and applies it by docs/ops/db-migrations.md. The app runs without it: until the two
-- tables exist a client report is made as before, and /agency/reports shows no report form.
--
-- Neither table is granted to a client role and neither has a policy, so row level security denies
-- anon and authenticated. The app reads and writes them as service_role, after the caller's own
-- session has answered is_member_for_site and seat_may, and names the account in each statement.
--
-- Every statement is re-runnable. Test:
--   pnpm --filter @crawlmouse/web exec vitest run "app/api/report-files/schedules/site/[siteId]/options/route.test.ts"

-- What one client site's report shows. A site with no row gets the whole report, with no note and no
-- cover. The composite key holds a row to the account its site is on.
create table if not exists public.client_report_options (
  site_id uuid primary key,
  account_id uuid not null,
  hidden_sections text[] not null default '{}',
  intro_note text,
  cover_page boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint client_report_options_site_account_fkey foreign key (site_id, account_id)
    references public.sites (id, account_id) on delete cascade,
  -- The keys are SECTION_KEYS (apps/web/lib/v2/reports/client-report-options.ts). The four in the
  -- second line are in every client report, so one of them stays.
  constraint client_report_options_sections check (
    hidden_sections <@ array['summary', 'fixes', 'trend', 'grades', 'changes', 'access', 'nojs']
    and not hidden_sections @> array['summary', 'fixes', 'trend', 'grades']),
  constraint client_report_options_note check (
    intro_note is null or length(intro_note) between 1 and 1000)
);
create index if not exists client_report_options_account_idx
  on public.client_report_options (account_id);

-- A named set of the same options, for any client site of the account. Using one copies it to the
-- site's row, so a template changed later leaves the clients it was used for as they are.
create table if not exists public.report_templates (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id) on delete cascade,
  name text not null,
  hidden_sections text[] not null default '{}',
  intro_note text,
  cover_page boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint report_templates_account_name_uq unique (account_id, name),
  constraint report_templates_name check (length(name) between 1 and 60),
  constraint report_templates_sections check (
    hidden_sections <@ array['summary', 'fixes', 'trend', 'grades', 'changes', 'access', 'nojs']
    and not hidden_sections @> array['summary', 'fixes', 'trend', 'grades']),
  constraint report_templates_note check (
    intro_note is null or length(intro_note) between 1 and 1000)
);

alter table public.client_report_options enable row level security;
alter table public.report_templates enable row level security;
revoke all on table public.client_report_options, public.report_templates
  from public, anon, authenticated;
grant all on table public.client_report_options, public.report_templates to service_role;

-- An account's row outlives its deletion (accounts.deleted_at), so the cascades above do not run
-- then. A note is free text a person wrote: it goes when the account is marked deleted.
create or replace function public.accounts_report_options_erased()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    delete from public.client_report_options o where o.account_id = new.id;
    delete from public.report_templates t where t.account_id = new.id;
  end if;
  return new;
end;
$$;
alter function public.accounts_report_options_erased() owner to postgres;
revoke all on function public.accounts_report_options_erased()
  from public, anon, authenticated, service_role;
drop trigger if exists accounts_report_options_erased on public.accounts;
create trigger accounts_report_options_erased
  after update of deleted_at on public.accounts
  for each row execute function public.accounts_report_options_erased();

-- ─── Rollback ─────────────────────────────────────────────────────────────────────────────────────
-- drop trigger if exists accounts_report_options_erased on public.accounts;
-- drop function if exists public.accounts_report_options_erased();
-- drop table if exists public.report_templates;
-- drop table if exists public.client_report_options;
