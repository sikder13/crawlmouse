/**
 * A database for the monitoring looks' tests (issue #641): every migration, then the looks schema the
 * issue describes, which is applied on production and whose migration files reach main apart from this
 * code (#638). Each statement stands down when a migration already made its object.
 */
import type { PGlite } from '@electric-sql/pglite';
import { postgrestOver } from '../../../../__tests__/helpers/postgrest-pglite';
import { accountOf, doorDb, signUp } from '../../../../__tests__/v2/_lib/door-pglite';
import { NEXT_SINCE } from '../../account/sites-test-support';

const LOOKS_SCHEMA = `
create table if not exists public.looks (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  kind text not null check (kind in
    ('daily_look', 'hourly_robots_day', 'deploy_look', 'rival_look', 'manual_look')),
  day date not null,
  started_at timestamptz not null,
  finished_at timestamptz,
  outcome text check (outcome in ('unchanged', 'changed', 'failed', 'refused')),
  reason text check (reason ~ '^[a-z0-9_]{1,40}$'),
  about_host text,
  check_id uuid,
  deploy_ref text,
  read_count integer not null default 1 check (read_count between 0 and 48),
  failed_count integer not null default 0,
  crawler_access jsonb check (jsonb_typeof(crawler_access) = 'object'),
  content_hash text check (content_hash ~ '^[0-9a-f]{64}$'),
  body text check (octet_length(body) <= 65536),
  created_at timestamptz not null default now(),
  check (failed_count between 0 and read_count),
  check ((reason is not null) = (coalesce(outcome, '') in ('failed', 'refused'))),
  check ((content_hash is null and body is null) or kind = 'hourly_robots_day'),
  check (deploy_ref is null or kind = 'deploy_look'),
  check ((about_host is not null) = (kind = 'rival_look'))
);
create unique index if not exists looks_site_daily_uq
  on public.looks (site_id, day) where kind = 'daily_look';
create unique index if not exists looks_site_robots_day_uq
  on public.looks (site_id, day) where kind = 'hourly_robots_day';
create table if not exists public.watched_pages (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  account_id uuid not null references public.accounts (id) on delete cascade,
  url text not null,
  path text not null,
  label text,
  enabled boolean not null default true,
  last_status integer,
  last_checked_at timestamptz,
  last_changed_at timestamptz,
  last_content_hash text,
  last_state jsonb check (jsonb_typeof(last_state) = 'object'),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (site_id, path)
);
alter table public.changes alter column check_id drop not null;
alter table public.changes drop constraint if exists changes_subject_check;
alter table public.changes add constraint changes_subject_check check (subject in
  ('crawler_access', 'text_without_js', 'grade', 'orphans', 'content', 'structure', 'deploy',
   'page_state'));
alter table public.changes
  add column if not exists source text check (source in ('full_audit', 'daily_look',
    'hourly_robots_read', 'deploy_look', 'rival_look', 'fix_retest')),
  add column if not exists about_host text,
  add column if not exists evidence jsonb check (jsonb_typeof(evidence) = 'object'),
  add column if not exists before jsonb check (jsonb_typeof(before) = 'array'),
  add column if not exists after jsonb check (jsonb_typeof(after) = 'array'),
  add column if not exists incident_id uuid,
  add column if not exists look_id uuid references public.looks (id) on delete cascade;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'changes_names_its_look') then
    alter table public.changes add constraint changes_names_its_look
      check (check_id is not null or look_id is not null);
  end if;
end $$;
-- As production and staging have it: a look's event has no check, and is not held to a check's key.
drop index if exists public.changes_idempotency_uq;
create unique index changes_idempotency_uq
  on public.changes (check_id, kind, subject, "where", ua, fix_id) nulls not distinct
  where check_id is not null;
create unique index if not exists changes_look_idempotency_uq
  on public.changes (look_id, kind, subject, "where", ua, fix_id) nulls not distinct
  where check_id is null;
grant select, insert, update, delete on public.looks, public.watched_pages to service_role;
-- The test database records the order in which looks were stored. created_at defaults to the
-- transaction's time, and two transactions can have the same time; ids are random.
create schema looks_test;
create table looks_test.insertion_order (
  look_id uuid primary key references public.looks (id) on delete cascade,
  position bigint generated always as identity
);
create function looks_test.record_insertion() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into looks_test.insertion_order (look_id) values (new.id);
  return new;
end;
$$;
create trigger looks_test_record_insertion after insert on public.looks
  for each row execute function looks_test.record_insertion();
`;

export const HOST = 'shop.lab.crawlmouse.com';

export type Row = Record<string, unknown>;

export interface LooksWorld {
  db: PGlite;
  sb: ReturnType<typeof postgrestOver>;
  userId: string;
  accountId: string;
  siteId: string;
  rows(sql: string, params?: unknown[]): Promise<Row[]>;
  /** The site's looks of a kind, oldest first. */
  looks(kind: string): Promise<Row[]>;
  changes(): Promise<Row[]>;
  /** Puts the account on a tier, with no trial. */
  tier(tier: 'free' | 'pro' | 'agency'): Promise<void>;
  watch(path: string): Promise<string>;
}

/** One Pro account with one kept site. */
export async function looksWorld(): Promise<LooksWorld> {
  const db = await doorDb();
  await db.exec(LOOKS_SCHEMA);
  const userId = await signUp(db, 'owner@example.test');
  const accountId = (await accountOf(db, userId)).id;
  const rows = async (sql: string, params: unknown[] = []) =>
    (await db.query<Row>(sql, params)).rows;
  const siteId = (
    await rows(`insert into public.sites (account_id, host) values ($1, $2) returning id`, [
      accountId,
      HOST,
    ])
  )[0]!.id as string;
  const world: LooksWorld = {
    db,
    sb: postgrestOver(db),
    userId,
    accountId,
    siteId,
    rows,
    looks: (kind) =>
      rows(
        `select looks.*, looks.day::text as day from public.looks
          join looks_test.insertion_order on insertion_order.look_id = looks.id
          where looks.site_id = $1 and looks.kind = $2
          order by looks.day, looks.started_at, insertion_order.position`,
        [siteId, kind],
      ),
    changes: () =>
      rows(`select * from public.changes where site_id = $1 order by detected_at, ua`, [siteId]),
    tier: async (tier) =>
      void (await rows(
        `update public.accounts set state = $2, tier = $2, trial_variant = null, trial_ends_at = null,
           current_subscription_id = $3,
           state_history = state_history || jsonb_build_object('state', $2::text, 'since', ${NEXT_SINCE})
         where id = $1`,
        [accountId, tier, tier === 'free' ? null : 'sub_looks'],
      )),
    watch: async (path) =>
      (
        await rows(
          `insert into public.watched_pages (site_id, account_id, url, path)
           values ($1, $2, $3, $4) returning id`,
          [siteId, accountId, `https://${HOST}${path}`, path],
        )
      )[0]!.id as string,
  };
  await world.tier('pro');
  return world;
}
