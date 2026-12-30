/**
 * A database for the incident state tests (issue #663): the looks' world, then the incident and
 * delivery tables as #638's migrations make them (commit d704d298, 20261229000001 and
 * 20261229000004), which reach main apart from this code. Each statement stands down when a
 * migration already made its object.
 */
import { looksWorld, type LooksWorld } from './looks-world';

const INCIDENTS_SCHEMA = `
create table if not exists public.incidents (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  opened_at timestamptz not null,
  closed_at timestamptz,
  level text not null check (level in ('urgent', 'worth_knowing', 'for_the_record')),
  cause_key text not null,
  acknowledged_by uuid references public.seats (id) on delete set null,
  acknowledged_at timestamptz,
  accepted_by uuid references public.seats (id) on delete set null,
  accepted_at timestamptz,
  last_seen_at timestamptz not null default now(),
  close_reason text check (close_reason in ('recovered', 'accepted', 'superseded')),
  acknowledged_note text,
  accepted_note text,
  five_part jsonb,
  constraint incidents_closed_after_open check (closed_at is null or closed_at >= opened_at),
  constraint incidents_ack_pair check ((acknowledged_by is null) = (acknowledged_at is null)),
  constraint incidents_accept_pair check ((accepted_by is null) = (accepted_at is null)),
  constraint incidents_last_seen_after_open check (last_seen_at >= opened_at),
  constraint incidents_close_reason_pair check ((closed_at is null) = (close_reason is null)),
  constraint incidents_ack_note_check check (acknowledged_note is null
    or (acknowledged_at is not null and length(acknowledged_note) between 1 and 500)),
  constraint incidents_accept_note_check check (accepted_note is null
    or (accepted_at is not null and length(accepted_note) between 1 and 500)),
  constraint incidents_five_part_check check (five_part is null or (
    jsonb_typeof(five_part) = 'object'
    and five_part ?& array['what_changed', 'where', 'likely_cause', 'next_step', 'what_tested']
    and (five_part - 'what_changed' - 'where' - 'likely_cause' - 'next_step' - 'what_tested')
      = '{}'::jsonb))
);
create unique index if not exists incidents_site_cause_open_uq
  on public.incidents (site_id, cause_key) where closed_at is null;
alter table public.incidents enable row level security;
revoke all on table public.incidents from public, anon, authenticated;
grant select, insert, update, delete on table public.incidents to service_role;
grant select (
  id, site_id, opened_at, last_seen_at, closed_at, close_reason, level, cause_key,
  acknowledged_by, acknowledged_at, acknowledged_note,
  accepted_by, accepted_at, accepted_note, five_part
) on public.incidents to authenticated;
drop policy if exists incidents_member_read on public.incidents;
create policy incidents_member_read on public.incidents
  for select to authenticated using (public.is_member_for_site(site_id));

create table if not exists public.incident_deliveries (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid references public.incidents (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  account_id uuid not null references public.accounts (id) on delete cascade,
  idempotency_key text not null unique check (length(idempotency_key) between 1 and 200),
  message_kind text not null check (message_kind in
    ('opened', 'escalated', 'recovered', 'reminder', 'digest', 'test')),
  level text not null check (level in ('urgent', 'worth_knowing', 'for_the_record')),
  channel text not null check (channel in ('email', 'slack', 'webhook')),
  destination_hash text not null check (destination_hash ~ '^[0-9a-f]{64}$'),
  destination_label text,
  status text not null check (status in ('pending', 'sent', 'failed', 'suppressed')),
  reason text,
  attempts smallint not null default 0 check (attempts between 0 and 5),
  next_retry_at timestamptz,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint incident_deliveries_reason check (
    (status in ('pending', 'sent') and reason is null)
    or (status in ('failed', 'suppressed') and reason is not null)),
  constraint incident_deliveries_suppressed check (
    status <> 'suppressed' or (attempts = 0 and next_retry_at is null))
);
grant select, insert, update, delete on table public.incident_deliveries to service_role;
`;

export const FIVE_PART = {
  what_changed: 'robots.txt now blocks GPTBot from every page.',
  where: 'https://shop.lab.crawlmouse.com/robots.txt',
  likely_cause: 'A deploy replaced robots.txt.',
  next_step: 'Remove the Disallow line for GPTBot.',
  what_tested: 'We read robots.txt twice, 2 minutes apart.',
};

/** When `open` opens an incident, as the row is read back. */
export const OPENED = '2026-12-29T08:00:00.000Z';

type Row = Record<string, unknown>;
type Tier = 'free' | 'pro' | 'agency';

export interface IncidentsWorld extends LooksWorld {
  /** The owner's seat. */
  seatId: string;
  /** Opens an incident on a site (the world's own by default), as the storage part would. */
  open(fields?: Row): Promise<string>;
  incident(id: string): Promise<Row>;
  /** A new person with a seat on the world's account; `sites` scopes the seat to those sites. */
  seat(
    role: 'account_manager' | 'developer',
    sites?: string[],
  ): Promise<{ userId: string; seatId: string }>;
  /** Another account, with a site of its own. */
  stranger(host: string): Promise<{ userId: string; accountId: string; siteId: string }>;
  addSite(accountId: string, host: string): Promise<string>;
}

export async function incidentsWorld(): Promise<IncidentsWorld> {
  const w = await looksWorld();
  await w.db.exec(INCIDENTS_SCHEMA);
  const one = async (sql: string, params: unknown[]) => (await w.rows(sql, params))[0]!;
  let n = 0;
  /** An account on a tier, with a history the viewer's reader takes (each state with its start). */
  const plan = (accountId: string, tier: Tier) =>
    w.rows(
      `update public.accounts set state = $2, tier = $2, trial_variant = null, trial_ends_at = null,
         current_subscription_id = $3,
         state_history = jsonb_build_array(state_history -> 0,
           jsonb_build_object('state', $2::text, 'since', now()))
        where id = $1`,
      [accountId, tier, tier === 'free' ? null : `sub_${accountId}`],
    );
  await plan(w.accountId, 'pro');
  const signUp = async (email: string) =>
    (
      await one(`insert into auth.users (id, email) values (gen_random_uuid(), $1) returning id`, [
        email,
      ])
    ).id as string;
  const addSite = async (accountId: string, host: string) =>
    (
      await one(`insert into public.sites (account_id, host) values ($1, $2) returning id`, [
        accountId,
        host,
      ])
    ).id as string;
  return {
    ...w,
    tier: async (tier) => void (await plan(w.accountId, tier)),
    seatId: (await one(`select id from public.seats where user_id = $1`, [w.userId])).id as string,
    addSite,
    async open(fields = {}) {
      const row: Row = {
        site_id: w.siteId,
        cause_key: `robots:gptbot:${++n}`,
        level: 'urgent',
        opened_at: OPENED,
        last_seen_at: OPENED,
        five_part: FIVE_PART,
        ...fields,
      };
      const { error, data } = await w.sb.from('incidents').insert(row).select('id').maybeSingle();
      if (error) throw new Error(error.message);
      return (data as { id: string }).id;
    },
    incident: (id) => one(`select * from public.incidents where id = $1`, [id]),
    async seat(role, sites) {
      const email = `${role}-${++n}@example.test`;
      const userId = await signUp(email);
      const seatId = (
        await one(
          `insert into public.seats (account_id, user_id, invited_email, role, status, accepted_at,
             client_scope_all) values ($1, $2, $3, $4, 'active', now(), $5) returning id`,
          [w.accountId, userId, email, role, sites === undefined],
        )
      ).id as string;
      for (const siteId of sites ?? [])
        await w.rows(
          `insert into public.seat_sites (seat_id, site_id, account_id) values ($1, $2, $3)`,
          [seatId, siteId, w.accountId],
        );
      return { userId, seatId };
    },
    async stranger(host) {
      const userId = await signUp(`stranger-${++n}@example.test`);
      const accountId = (
        await one(`select default_account_id as id from public.users where id = $1`, [userId])
      ).id as string;
      await plan(accountId, 'pro');
      return { userId, accountId, siteId: await addSite(accountId, host) };
    },
  };
}
