-- Reporting ticket 1, revision 2: the original failing pages of each fix, in generations, and each
-- later re-check of them.
--
-- DRAFT FOR REVIEW. Not applied to staging or production. Not committed.
-- Replaces the first draft (ticket1-migration.sql). Neither draft has been applied anywhere.
-- Proposed file name once approved:
--   infra/supabase/migrations/<timestamp>_reporting_t1_fix_originals.sql
-- Rollback: ticket1-rollback-v2.sql
--   (proposed infra/supabase/rollbacks/<timestamp>_reporting_t1_fix_originals.revert.sql)
--
-- Creates two tables and nothing else changes:
--   fix_originals  one row per fix per generation, keyed (fix_id, generation): the failing URLs
--                  frozen for that fix, the rule and its version, the check they were frozen from,
--                  and why that generation was frozen. Generation 1 is the fix's first sighting
--                  ('first_seen') or the first check after the reporting switch was turned on
--                  ('first_check_after_switch'). A later generation is frozen at the first check
--                  after that rule's version changes ('rule_version_change'). Earlier generations
--                  and their re-checks stay as history. Reports say "re-baselined on <date>" from
--                  the new generation's frozen_at.
--   fix_rechecks   one row per fix per generation per distinct result, referencing
--                  fix_originals (fix_id, generation): that generation's originals split into
--                  failed, unknown, retired and not rechecked this time, plus a count of new
--                  failures. Passed URLs are not stored: passed = originals minus those four lists.
--                  A later check whose result is the same as the generation's latest row does not
--                  add a row; it moves last_confirmed_check_id and raises confirmed_count.
--
-- No existing fix is given a history: this migration inserts no rows.
--
-- Unkept audits: an originals row is refused when the fix's site has sites.account_id null, which
-- is how the schema marks a site no account keeps (migration 003: "Null for an audit nobody has
-- kept").
--
-- Access: RLS on. A signed-in member reads a row only when is_member_for_fix() says the member's
-- seat covers the fix's site. anon and authenticated hold no write privilege. Only service_role
-- writes.
--
-- Deletion: fix_originals cascades from site_fixes, and fix_rechecks cascades from its originals
-- generation, so both go wherever a fix goes. References to checks are deferrable initially
-- deferred, as fix_events.check_id is.
--
-- Every statement is re-runnable. If a fix_originals table without a generation column is already
-- there (the first draft's shape), this file stops and changes nothing.

do $$
begin
  if to_regclass('public.fix_originals') is not null
     and not exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'fix_originals'
                        and column_name = 'generation') then
    raise exception 'reporting t1 v2: a fix_originals table without generation already exists; this draft does not alter it'
      using errcode = '55000';
  end if;
end;
$$;

-- ─── Helpers for the CHECK constraints ────────────────────────────────────────────────────────────
-- A CHECK cannot hold a subquery, so the list rules live in immutable functions.

-- A stored URL list: no null element, no duplicates, each URL 1 to 2048 characters (the crawl's
-- MAX_URL_LENGTH), and sorted in byte order, so two equal sets are stored identically and a plain
-- array comparison tells whether a result changed.
create or replace function public.fix_url_list_ok(p_urls text[])
returns boolean
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select p_urls is not null
     and array_ndims(p_urls) is distinct from 2
     and array_position(p_urls, null) is null
     and not exists (
       select 1 from unnest(p_urls) as u(url)
        where pg_catalog.char_length(u.url) < 1 or pg_catalog.char_length(u.url) > 2048)
     and (select pg_catalog.count(distinct u.url) from unnest(p_urls) as u(url))
         = pg_catalog.cardinality(p_urls)
     and p_urls = coalesce(
       (select pg_catalog.array_agg(u.url order by u.url collate "C")
          from unnest(p_urls) as u(url)),
       '{}'::text[])
$$;

-- No URL is in two of the four lists. The lists are joined end to end, so a URL counted twice
-- across them is a duplicate in the joined list.
create or replace function public.fix_url_lists_disjoint(p_a text[], p_b text[], p_c text[], p_d text[])
returns boolean
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select (select pg_catalog.count(distinct u.url)
            from unnest(p_a || p_b || p_c || p_d) as u(url))
       = pg_catalog.cardinality(p_a) + pg_catalog.cardinality(p_b)
         + pg_catalog.cardinality(p_c) + pg_catalog.cardinality(p_d)
$$;

-- A CHECK runs as the role that writes, so service_role must be able to execute these two.
revoke all on function public.fix_url_list_ok(text[]) from public, anon, authenticated;
revoke all on function public.fix_url_lists_disjoint(text[], text[], text[], text[]) from public, anon, authenticated;
grant execute on function public.fix_url_list_ok(text[]) to service_role;
grant execute on function public.fix_url_lists_disjoint(text[], text[], text[], text[]) to service_role;

-- ─── fix_originals: one row per fix per generation ────────────────────────────────────────────────

create table if not exists public.fix_originals (
  fix_id uuid not null references public.site_fixes (id) on delete cascade,
  -- 1 for the first frozen list. Each later generation is the one before it plus 1.
  generation integer not null check (generation >= 1),
  -- site_fixes.fingerprint. type alone is not unique on a site; (site_id, fingerprint) is.
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{16}$'),
  -- site_fixes.type, copied so the row names its rule without a join.
  rule_id text not null,
  -- From the rule-version table in code. A later generation carries the rule's new version.
  rule_version integer not null check (rule_version >= 1),
  -- The frozen failing URLs, in the canonical spelling page_results.url stores.
  -- At least one address: a fix whose detector has no URL list gets no originals row.
  -- At most 2,000: MAX_PAGE_CAP, the most pages one check is given.
  urls text[] not null check (public.fix_url_list_ok(urls)),
  -- Deferred, as fix_events.check_id: a site delete removes checks and fixes in one statement.
  baseline_check_id uuid not null references public.checks (id) deferrable initially deferred,
  baseline_kind text not null,
  frozen_at timestamptz not null default now(),
  constraint fix_originals_pkey primary key (fix_id, generation),
  constraint fix_originals_urls_count check (
    cardinality(urls) >= 1 and cardinality(urls) <= 2000),
  constraint fix_originals_baseline_kind check (
    (generation = 1 and baseline_kind in ('first_seen', 'first_check_after_switch'))
    or (generation > 1 and baseline_kind = 'rule_version_change'))
);

create index if not exists fix_originals_baseline_check_idx
  on public.fix_originals (baseline_check_id);

-- ─── fix_rechecks: one row per fix per generation per distinct result ─────────────────────────────

create table if not exists public.fix_rechecks (
  id uuid primary key default gen_random_uuid(),
  fix_id uuid not null,
  generation integer not null,
  -- The check that first produced this result.
  check_id uuid not null references public.checks (id) deferrable initially deferred,
  -- The latest check that produced the same result again. Equal to check_id until one does.
  last_confirmed_check_id uuid not null references public.checks (id) deferrable initially deferred,
  -- How many checks produced this result, the first one included.
  confirmed_count integer not null default 1 check (confirmed_count >= 1),
  failed_urls text[] not null default '{}' check (public.fix_url_list_ok(failed_urls)),
  unknown_urls text[] not null default '{}' check (public.fix_url_list_ok(unknown_urls)),
  retired_urls text[] not null default '{}' check (public.fix_url_list_ok(retired_urls)),
  -- Originals this check did not visit or did not measure. Never a pass and never a fail.
  not_rechecked_urls text[] not null default '{}' check (public.fix_url_list_ok(not_rechecked_urls)),
  -- Pages outside the originals that fail the rule now. A count, not a list.
  new_failures integer not null default 0 check (new_failures >= 0),
  -- The rule version this re-check judged with. It must equal this generation's rule_version.
  rule_version integer not null check (rule_version >= 1),
  recorded_at timestamptz not null default now(),
  constraint fix_rechecks_originals_fkey foreign key (fix_id, generation)
    references public.fix_originals (fix_id, generation) on delete cascade,
  constraint fix_rechecks_fix_generation_check_uq unique (fix_id, generation, check_id),
  constraint fix_rechecks_lists_disjoint check (public.fix_url_lists_disjoint(
    failed_urls, unknown_urls, retired_urls, not_rechecked_urls))
);

create index if not exists fix_rechecks_fix_recorded_idx
  on public.fix_rechecks (fix_id, generation, recorded_at desc, id desc);
create index if not exists fix_rechecks_check_idx on public.fix_rechecks (check_id);
create index if not exists fix_rechecks_last_confirmed_idx
  on public.fix_rechecks (last_confirmed_check_id);

-- ─── References and frozen columns ────────────────────────────────────────────────────────────────

-- An originals row names its own fix's fingerprint and type, and a baseline check of the fix's site.
-- The site must be kept by an account. A later generation follows the one before it and carries a
-- different rule version.
create or replace function public.fix_originals_guard()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_fix record;
  v_prev integer;
begin
  if tg_op = 'UPDATE' then
    raise exception 'fix_originals is frozen: a row is never updated' using errcode = '55000';
  end if;
  select f.site_id, f.fingerprint, f.type, s.account_id
    into v_fix
    from public.site_fixes f
    join public.sites s on s.id = f.site_id
   where f.id = new.fix_id;
  if not found then
    raise exception 'fix_originals: no such fix' using errcode = '23503';
  end if;
  if v_fix.account_id is null then
    raise exception 'fix_originals: no originals for a site no account keeps'
      using errcode = '23514';
  end if;
  if new.fingerprint <> v_fix.fingerprint or new.rule_id <> v_fix.type then
    raise exception 'fix_originals: fingerprint and rule_id must be the fix''s own'
      using errcode = '23514';
  end if;
  if not exists (select 1 from public.checks c
                  where c.id = new.baseline_check_id and c.site_id = v_fix.site_id) then
    raise exception 'fix_originals: baseline_check_id must be a check of the fix''s site'
      using errcode = '23503';
  end if;
  if new.generation > 1 then
    select o.rule_version into v_prev
      from public.fix_originals o
     where o.fix_id = new.fix_id and o.generation = new.generation - 1;
    if not found then
      raise exception 'fix_originals: generation % needs generation % first',
        new.generation, new.generation - 1
        using errcode = '23514';
    end if;
    if v_prev = new.rule_version then
      raise exception 'fix_originals: a new generation needs a different rule_version'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

-- A re-check names checks of the fix's site, and belongs to one originals generation.
-- On INSERT, its four lists hold only that generation's originals, and its rule_version is that
-- generation's. On UPDATE only last_confirmed_check_id and confirmed_count may change, and
-- confirmed_count only rises. The originals lookup and the containment test run on INSERT only:
-- an UPDATE cannot change the lists, the generation, or the rule version.
create or replace function public.fix_rechecks_guard()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_site uuid;
  v_urls text[];
  v_version integer;
  v_listed text[];
begin
  if tg_op = 'UPDATE' then
    if (new.id, new.fix_id, new.generation, new.check_id, new.failed_urls, new.unknown_urls,
        new.retired_urls, new.not_rechecked_urls, new.new_failures, new.rule_version, new.recorded_at)
       is distinct from
       (old.id, old.fix_id, old.generation, old.check_id, old.failed_urls, old.unknown_urls,
        old.retired_urls, old.not_rechecked_urls, old.new_failures, old.rule_version, old.recorded_at) then
      raise exception 'fix_rechecks: only last_confirmed_check_id and confirmed_count may change'
        using errcode = '55000';
    end if;
    if new.confirmed_count < old.confirmed_count then
      raise exception 'fix_rechecks: confirmed_count only rises' using errcode = '55000';
    end if;

    select f.site_id into v_site
      from public.site_fixes f where f.id = new.fix_id;
    if not found then
      raise exception 'fix_rechecks: no such fix' using errcode = '23503';
    end if;
    if not exists (select 1 from public.checks c
                    where c.id = new.last_confirmed_check_id and c.site_id = v_site) then
      raise exception 'fix_rechecks: last_confirmed_check_id must be a check of the fix''s site'
        using errcode = '23503';
    end if;
    return new;
  end if;

  select f.site_id, o.urls, o.rule_version into v_site, v_urls, v_version
    from public.fix_originals o join public.site_fixes f on f.id = o.fix_id
   where o.fix_id = new.fix_id and o.generation = new.generation;
  if not found then
    raise exception 'fix_rechecks: the fix has no originals generation %', new.generation
      using errcode = '23503';
  end if;

  if new.rule_version <> v_version then
    raise exception 'fix_rechecks: rule_version must be the generation''s rule_version'
      using errcode = '23514';
  end if;

  if not exists (select 1 from public.checks c
                  where c.id = new.check_id and c.site_id = v_site)
     or not exists (select 1 from public.checks c
                     where c.id = new.last_confirmed_check_id and c.site_id = v_site) then
    raise exception 'fix_rechecks: check_id and last_confirmed_check_id must be checks of the fix''s site'
      using errcode = '23503';
  end if;

  v_listed := new.failed_urls || new.unknown_urls || new.retired_urls || new.not_rechecked_urls;
  if not (v_listed <@ v_urls) then
    raise exception 'fix_rechecks: every listed URL must be one of this generation''s originals'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.fix_originals_guard() from public, anon, authenticated, service_role;
revoke all on function public.fix_rechecks_guard() from public, anon, authenticated, service_role;

drop trigger if exists fix_originals_guard on public.fix_originals;
create trigger fix_originals_guard before insert or update on public.fix_originals
  for each row execute function public.fix_originals_guard();

drop trigger if exists fix_rechecks_guard on public.fix_rechecks;
create trigger fix_rechecks_guard before insert or update on public.fix_rechecks
  for each row execute function public.fix_rechecks_guard();

-- ─── Access ───────────────────────────────────────────────────────────────────────────────────────

alter table public.fix_originals enable row level security;
alter table public.fix_rechecks enable row level security;

revoke all on table public.fix_originals, public.fix_rechecks from public, anon, authenticated;
grant all on table public.fix_originals, public.fix_rechecks to service_role;

-- SELECT per column, as migration 003 grants it, so a column added later stays hidden until granted.
grant select (fix_id, generation, fingerprint, rule_id, rule_version, urls, baseline_check_id,
              baseline_kind, frozen_at)
  on public.fix_originals to authenticated;
grant select (id, fix_id, generation, check_id, last_confirmed_check_id, confirmed_count, failed_urls,
              unknown_urls, retired_urls, not_rechecked_urls, new_failures, rule_version, recorded_at)
  on public.fix_rechecks to authenticated;

drop policy if exists fix_originals_member_read on public.fix_originals;
create policy fix_originals_member_read on public.fix_originals
  for select to authenticated using (public.is_member_for_fix(fix_id));

drop policy if exists fix_rechecks_member_read on public.fix_rechecks;
create policy fix_rechecks_member_read on public.fix_rechecks
  for select to authenticated using (public.is_member_for_fix(fix_id));
