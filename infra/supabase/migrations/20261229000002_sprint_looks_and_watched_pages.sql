-- Sprint DB Change 1: Look record (public.looks) and watched pages (public.watched_pages).
-- Prerequisite: Ticket 0b (adds changes.look_id, changes_check_or_look, public.incidents).
-- Additive. NOT APPLIED ANYWHERE.
-- Rollback: 01_looks_and_watched_pages.rollback.sql.


set local lock_timeout = '5s';

-- 1. Monitoring look record.
-- One row per daily_look, deploy_look, rival_look, or manual_look.
-- A manual_look is "Check now" on the Timeline: a look, not a full audit. It has no unique index.
-- Its cap (6 per site per 24 hours) is enforced in the one server function that starts it, not here.
-- A failed or refused look is stored with its outcome and a reason.
-- One daily rollup row per site per UTC day for hourly robots.txt reads (hourly_robots_day),
-- holding read_count and failed_count instead of 720 rows/site/month.
-- "Not checked" on the Timeline is the absence of a row for that day.
create table if not exists public.looks (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  kind text not null check (kind in ('daily_look', 'hourly_robots_day', 'deploy_look', 'rival_look', 'manual_look')),
  day date not null,
  started_at timestamptz not null,
  finished_at timestamptz,
  outcome text not null check (outcome in ('unchanged', 'changed', 'failed', 'refused')),
  reason text,
  about_host text,
  check_id uuid,
  deploy_ref text,
  read_count integer not null default 1 check (read_count between 0 and 48),
  failed_count integer not null default 0 check (failed_count >= 0 and failed_count <= read_count),
  crawler_access jsonb,
  -- What the hourly robots.txt read saw, so the Incident board can show robots.txt before and after.
  -- Written only for hourly_robots_day. body is never granted to authenticated.
  content_hash text,
  body text,
  created_at timestamptz not null default now(),
  constraint looks_reason_check check (reason is null or reason ~ '^[a-z0-9_]{1,40}$'),
  constraint looks_reason_pair check ((outcome in ('failed', 'refused')) = (reason is not null)),
  constraint looks_content_hash_check check (content_hash is null or content_hash ~ '^[0-9a-f]{64}$'),
  constraint looks_body_size check (body is null or octet_length(body) <= 65536),
  constraint looks_robots_body_kind check (
    kind = 'hourly_robots_day' or (content_hash is null and body is null)),
  constraint looks_finished_after_start check (finished_at is null or finished_at >= started_at),
  constraint looks_about_host_check check (
    about_host is null or (length(about_host) between 1 and 253 and about_host = lower(about_host))),
  constraint looks_rival_host check ((kind = 'rival_look') = (about_host is not null)),
  constraint looks_deploy_ref_check check (
    deploy_ref is null or (kind = 'deploy_look' and length(deploy_ref) between 1 and 200)),
  constraint looks_crawler_access_obj check (
    crawler_access is null or jsonb_typeof(crawler_access) = 'object'),
  constraint looks_check_site_fkey foreign key (check_id, site_id)
    references public.checks (id, site_id) on delete set null (check_id)
);

create unique index if not exists looks_site_daily_uq
  on public.looks (site_id, day) where kind = 'daily_look';
create unique index if not exists looks_site_hourly_robots_uq
  on public.looks (site_id, day) where kind = 'hourly_robots_day';
create unique index if not exists looks_site_rival_uq
  on public.looks (site_id, about_host, started_at) where kind = 'rival_look';
create index if not exists looks_site_day_idx
  on public.looks (site_id, day desc, started_at desc);
create index if not exists looks_check_idx
  on public.looks (check_id, site_id) where check_id is not null;

-- Wire Ticket 0b's changes.look_id to public.looks.
-- ON DELETE CASCADE ensures look retention/purge never violates changes_check_or_look
-- on look-only changes (where check_id is null).
alter table public.changes drop constraint if exists changes_look_id_fkey;
alter table public.changes add constraint changes_look_id_fkey
  foreign key (look_id) references public.looks (id) on delete cascade;

-- 2. Watched pages per site.
-- Checked during daily_look; differences emit rows into public.changes (subject = 'page_state').
create table if not exists public.watched_pages (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  account_id uuid not null references public.accounts (id) on delete cascade,
  url text not null check (length(url) between 1 and 2048 and url ~ '^https?://'),
  path text not null check (length(path) between 1 and 2048 and left(path, 1) = '/'),
  label text check (label is null or length(label) between 1 and 120),
  enabled boolean not null default true,
  last_status smallint check (last_status is null or last_status between 100 and 599),
  last_checked_at timestamptz,
  last_changed_at timestamptz,
  last_content_hash text check (last_content_hash is null or last_content_hash ~ '^[0-9a-f]{64}$'),
  -- The compared state: status code, word count and each crawler's outcome. A change event is written
  -- only when one of those fields differs. last_content_hash is kept only as a shortcut to skip parsing,
  -- because a hash of the HTML changes on every nonce or timestamp.
  last_state jsonb,
  created_by uuid references public.seats (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint watched_pages_site_account_fkey foreign key (site_id, account_id)
    references public.sites (id, account_id) on delete cascade,
  constraint watched_pages_last_state_check check (
    last_state is null
    or (jsonb_typeof(last_state) = 'object' and octet_length(last_state::text) <= 8192))
);

create unique index if not exists watched_pages_site_path_uq
  on public.watched_pages (site_id, path);
create index if not exists watched_pages_site_enabled_idx
  on public.watched_pages (site_id) where enabled;
create index if not exists watched_pages_account_idx
  on public.watched_pages (account_id);

-- At most 25 watched pages per site, enforced in the database. The site row is locked first, so two
-- inserts racing for the last place are counted one after the other. The app check alone can be raced.
create or replace function public.watched_pages_cap_check()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_count integer;
begin
  perform 1 from public.sites s where s.id = new.site_id for update;
  select pg_catalog.count(*)::integer into v_count
    from public.watched_pages wp
   where wp.site_id = new.site_id;
  if v_count >= 25 then
    raise exception 'watched_pages: a site may have at most 25 watched pages' using errcode = '23514';
  end if;
  return new;
end;
$$;

alter function public.watched_pages_cap_check() owner to postgres;
revoke all on function public.watched_pages_cap_check() from public, anon, authenticated, service_role;

drop trigger if exists watched_pages_cap_check on public.watched_pages;
create trigger watched_pages_cap_check
  before insert on public.watched_pages
  for each row execute function public.watched_pages_cap_check();

-- 3. RLS and explicit column grants.
alter table public.looks enable row level security;
revoke all on table public.looks from public, anon, authenticated;
grant select, insert, update, delete on table public.looks to service_role;
-- body is NOT granted to authenticated.
grant select (
  id, site_id, kind, day, started_at, finished_at, outcome, reason, about_host,
  check_id, deploy_ref, read_count, failed_count, crawler_access, content_hash, created_at
) on public.looks to authenticated;

drop policy if exists looks_member_read on public.looks;
create policy looks_member_read on public.looks
  for select to authenticated using (public.is_member_for_site(site_id));

alter table public.watched_pages enable row level security;
revoke all on table public.watched_pages from public, anon, authenticated;
grant select, insert, update, delete on table public.watched_pages to service_role;
grant select (
  id, site_id, account_id, url, path, label, enabled, last_status,
  last_checked_at, last_changed_at, last_state, created_at, updated_at
) on public.watched_pages to authenticated;

drop policy if exists watched_pages_member_read on public.watched_pages;
create policy watched_pages_member_read on public.watched_pages
  for select to authenticated using (public.is_member_for_site(site_id));

-- Expose Ticket 0b's new changes columns to authenticated members for Timeline reads.
grant select (
  source, about_host, evidence, before, after, incident_id, look_id
) on public.changes to authenticated;

-- 4. Update removed-site purge so looks and watched_pages go with the site's changes and incidents.
create or replace function public.delete_removed_site_checks(p_site uuid, p_before timestamptz,
                                                             p_checks uuid[])
returns integer
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_count integer;
begin
  perform 1
     from public.sites s
    where s.id = p_site
      and s.account_id is not null
      and s.removed_at is not null
      and s.removed_at < p_before
      for update;
  if not found then
    return null;
  end if;
  if exists (select 1 from public.checks c
              where c.site_id = p_site and c.status in ('queued', 'running')) then
    return null;
  end if;

  update public.alert_rules r
     set last_fired_at = null, last_fired_check_id = null
   where r.last_fired_check_id = any (p_checks);

  delete from public.changes ch where ch.site_id = p_site;
  delete from public.looks l where l.site_id = p_site;
  delete from public.watched_pages wp where wp.site_id = p_site;
  delete from public.incidents i where i.site_id = p_site;
  delete from public.site_fixes f where f.site_id = p_site;

  with gone as (
    delete from public.checks c
     where c.site_id = p_site and c.id = any (p_checks)
    returning 1)
  select pg_catalog.count(*)::integer into v_count from gone;
  return v_count;
end;
$$;

alter function public.delete_removed_site_checks(uuid, timestamptz, uuid[]) owner to postgres;

