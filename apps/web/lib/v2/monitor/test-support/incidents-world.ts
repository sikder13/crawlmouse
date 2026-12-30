/**
 * A database for the incident store's tests (issue #662): the looks' world, then the incident tables as
 * migrations 20261229000001 and 20261229000004 make them. Those files reach main apart from this code
 * (#638; read at d704d298db13bb9a2e73f66f721d967376feed59). Each statement stands down when a migration
 * already made its object. `seen_source` (issue #705) is added here until its own migration is in the
 * tree; the table may be there without it.
 */
import {
  postgrestOver,
  type PostgrestOptions,
} from '../../../../__tests__/helpers/postgrest-pglite';
import { accountOf, signUp } from '../../../../__tests__/v2/_lib/door-pglite';
import { looksWorld, type LooksWorld } from './looks-world';

const INCIDENTS_SCHEMA = `
create table if not exists public.incidents (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  opened_at timestamptz not null,
  closed_at timestamptz,
  level text not null,
  cause_key text not null,
  acknowledged_by uuid references public.seats (id) on delete set null,
  acknowledged_at timestamptz,
  accepted_by uuid references public.seats (id) on delete set null,
  accepted_at timestamptz,
  last_seen_at timestamptz not null default now(),
  close_reason text,
  acknowledged_note text,
  accepted_note text,
  five_part jsonb,
  constraint incidents_level_check check (level in ('urgent', 'worth_knowing', 'for_the_record')),
  constraint incidents_closed_after_open check (closed_at is null or closed_at >= opened_at),
  constraint incidents_ack_pair check ((acknowledged_by is null) = (acknowledged_at is null)),
  constraint incidents_accept_pair check ((accepted_by is null) = (accepted_at is null)),
  constraint incidents_last_seen_after_open check (last_seen_at >= opened_at),
  constraint incidents_close_reason_check check (
    close_reason is null or close_reason in ('recovered', 'accepted', 'superseded')),
  constraint incidents_close_reason_pair check ((closed_at is null) = (close_reason is null)),
  constraint incidents_ack_note_check check (
    acknowledged_note is null
    or (acknowledged_at is not null and length(acknowledged_note) between 1 and 500)),
  constraint incidents_accept_note_check check (
    accepted_note is null
    or (accepted_at is not null and length(accepted_note) between 1 and 500)),
  constraint incidents_five_part_check check (
    five_part is null or (
      jsonb_typeof(five_part) = 'object'
      and five_part ?& array['what_changed', 'where', 'likely_cause', 'next_step', 'what_tested']
      and (five_part - 'what_changed' - 'where' - 'likely_cause' - 'next_step' - 'what_tested')
        = '{}'::jsonb
      and jsonb_typeof(five_part -> 'what_changed') = 'string'
      and jsonb_typeof(five_part -> 'where') = 'string'
      and jsonb_typeof(five_part -> 'likely_cause') = 'string'
      and jsonb_typeof(five_part -> 'what_tested') = 'string'
      and jsonb_typeof(five_part -> 'next_step') = 'string'
      and octet_length(five_part ->> 'what_changed') between 1 and 1000
      and octet_length(five_part ->> 'where') between 1 and 1000
      and octet_length(five_part ->> 'likely_cause') between 1 and 1000
      and octet_length(five_part ->> 'what_tested') between 1 and 1000
      and octet_length(five_part ->> 'next_step') between 1 and 1000))
);
alter table public.incidents add column if not exists seen_source text;
alter table public.incidents drop constraint if exists incidents_seen_source_check;
alter table public.incidents add constraint incidents_seen_source_check check (
  seen_source is null or seen_source in (
    'full_audit', 'daily_look', 'hourly_robots_read', 'deploy_look',
    'rival_look', 'fix_retest', 'manual_look'));
create unique index if not exists incidents_site_cause_open_uq
  on public.incidents (site_id, cause_key) where closed_at is null;
create table if not exists public.incident_deliveries (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid references public.incidents (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  account_id uuid not null references public.accounts (id) on delete cascade,
  idempotency_key text not null unique check (length(idempotency_key) between 1 and 200),
  message_kind text not null check (
    message_kind in ('opened', 'escalated', 'recovered', 'reminder', 'digest', 'test')),
  level text not null check (level in ('urgent', 'worth_knowing', 'for_the_record')),
  channel text not null check (channel in ('email', 'slack', 'webhook')),
  destination_hash text not null check (destination_hash ~ '^[0-9a-f]{64}$'),
  destination_label text check (
    destination_label is null or length(destination_label) between 1 and 120),
  status text not null check (status in ('pending', 'sent', 'failed', 'suppressed')),
  reason text check (reason is null or reason ~ '^[a-z0-9_]{1,40}$'),
  attempts smallint not null default 0 check (attempts between 0 and 5),
  http_status smallint check (http_status is null or http_status between 100 and 599),
  provider_message_id text check (
    provider_message_id is null or length(provider_message_id) <= 200),
  error_code text check (error_code is null or error_code ~ '^[a-z0-9_]{1,40}$'),
  next_retry_at timestamptz,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint incident_deliveries_site_account_fkey foreign key (site_id, account_id)
    references public.sites (id, account_id) on delete cascade,
  constraint incident_deliveries_incident_kind check (
    (incident_id is null) = (message_kind in ('digest', 'test'))),
  constraint incident_deliveries_sent check ((status = 'sent') = (sent_at is not null)),
  constraint incident_deliveries_reason check (
    (status in ('pending', 'sent') and reason is null)
    or (status in ('failed', 'suppressed') and reason is not null)),
  constraint incident_deliveries_suppressed check (
    status <> 'suppressed' or (attempts = 0 and next_retry_at is null))
);
revoke all on public.incidents, public.incident_deliveries from public, anon, authenticated;
grant select, insert, update, delete on public.incidents, public.incident_deliveries to service_role;
`;

export interface Account {
  userId: string;
  accountId: string;
  seatId: string;
  siteId: string;
}

export interface IncidentsWorld extends LooksWorld, Account {
  /** Another account, with a site of its own. */
  other: Account;
  /** A client over the same database, with a hook ahead of each request. */
  client(options: PostgrestOptions): LooksWorld['sb'];
  /** Another site of the account. */
  addSite(host: string): Promise<string>;
  /** Puts the world back as it was made, for the next test: no incident, and both seats and sites on. */
  reset(): Promise<void>;
}

export async function incidentsWorld(): Promise<IncidentsWorld> {
  const w = await looksWorld();
  await w.db.exec(INCIDENTS_SCHEMA);
  const seatOf = async (accountId: string) =>
    (await w.rows(`select id from public.seats where account_id = $1`, [accountId]))[0]!
      .id as string;
  const siteOf = async (accountId: string, host: string) =>
    (
      await w.rows(`insert into public.sites (account_id, host) values ($1, $2) returning id`, [
        accountId,
        host,
      ])
    )[0]!.id as string;
  const userId = await signUp(w.db, 'other@example.test');
  const accountId = (await accountOf(w.db, userId)).id;
  const other = {
    userId,
    accountId,
    seatId: await seatOf(accountId),
    siteId: await siteOf(accountId, 'client-1.lab.crawlmouse.com'),
  };
  return {
    ...w,
    seatId: await seatOf(w.accountId),
    other,
    client: (options) => postgrestOver(w.db, options),
    addSite: (host) => siteOf(w.accountId, host),
    async reset() {
      await w.db.exec(`
        delete from public.changes;
        delete from public.incident_deliveries;
        delete from public.incidents;
        update public.seats s set status = 'active', removed_at = null, invited_email = u.email
          from public.users u where u.id = s.user_id;
        update public.sites set removed_at = null;
      `);
      await w.rows(`delete from public.sites where id <> $1 and id <> $2`, [
        w.siteId,
        other.siteId,
      ]);
    },
  };
}
