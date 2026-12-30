/**
 * A database for the incidents' tests (issues #662 and #663): the looks' world, whose migrations make
 * the incident and delivery tables (20261229000001 and 20261229000004), with a second account beside it.
 */
import {
  postgrestOver,
  type PostgrestOptions,
} from '../../../../__tests__/helpers/postgrest-pglite';
import { accountOf, signUp } from '../../../../__tests__/v2/_lib/door-pglite';
import { looksWorld, type LooksWorld } from './looks-world';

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

export interface Account {
  userId: string;
  accountId: string;
  seatId: string;
  siteId: string;
}

/** What a route is saved with; what is left out is kept, as the function keeps it. */
export interface RouteSave {
  accountId?: string;
  siteId?: string;
  client?: string;
  enabled?: boolean;
  contacts?: string[];
  slack?: string;
  slackChannel?: string;
  clearSlack?: boolean;
  webhookId?: string;
  minLevel?: 'urgent' | 'worth_knowing' | 'for_the_record';
}

export interface IncidentsWorld extends LooksWorld, Account {
  /** Another account, with a site of its own. */
  other: Account;
  /** A client over the same database, with a hook ahead of each request. */
  client(options: PostgrestOptions): LooksWorld['sb'];
  /** Another site, of the world's own account by default. */
  addSite(host: string, accountId?: string): Promise<string>;
  /** Opens an incident on a site (the world's own by default), as the storage part would. */
  open(fields?: Row): Promise<string>;
  incident(id: string): Promise<Row>;
  /** A new person with a seat on the world's account; `sites` scopes the seat to those sites. */
  seat(
    role: 'account_manager' | 'developer',
    sites?: string[],
  ): Promise<{ userId: string; seatId: string }>;
  /**
   * Saves a client's alert route through `save_client_alert_route`, on when `enabled` is not given: for
   * a site (the world's own by default), or for the client named. The account is on Agency.
   */
  route(save: RouteSave): Promise<void>;
  /** A new Pro account, with a site of its own. */
  stranger(host: string): Promise<{ userId: string; accountId: string; siteId: string }>;
  /** Puts the world back as it was made, for the next test: no incident, and both seats and sites on. */
  reset(): Promise<void>;
}

export async function incidentsWorld(): Promise<IncidentsWorld> {
  const w = await looksWorld();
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
  const seatOf = async (accountId: string) =>
    (await one(`select id from public.seats where account_id = $1`, [accountId])).id as string;
  const addSite = async (host: string, accountId = w.accountId) =>
    (
      await one(`insert into public.sites (account_id, host) values ($1, $2) returning id`, [
        accountId,
        host,
      ])
    ).id as string;
  const userId = await signUp(w.db, 'other@example.test');
  const accountId = (await accountOf(w.db, userId)).id;
  const other = {
    userId,
    accountId,
    seatId: await seatOf(accountId),
    siteId: await addSite('client-1.lab.crawlmouse.com', accountId),
  };
  return {
    ...w,
    tier: async (tier) => void (await plan(w.accountId, tier)),
    seatId: await seatOf(w.accountId),
    other,
    client: (options) => postgrestOver(w.db, options),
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
      const userId = await signUp(w.db, email);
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
    async route(save) {
      const { accountId: account = w.accountId, client = null } = save;
      await w.rows(
        `select public.save_client_alert_route(p_account => $1, p_site => $2, p_client_label => $3,
           p_slack_url => $4, p_slack_channel_label => $5, p_clear_slack => $6, p_enabled => $7,
           p_min_level => $8, p_email_recipients => $9, p_webhook_destination_id => $10)`,
        [
          account,
          client === null ? (save.siteId ?? w.siteId) : null,
          client,
          save.slack ?? null,
          save.slackChannel ?? null,
          save.clearSlack ?? false,
          save.enabled ?? null,
          save.minLevel ?? null,
          save.contacts ?? null,
          save.webhookId ?? null,
        ],
      );
    },
    async stranger(host) {
      const userId = await signUp(w.db, `stranger-${++n}@example.test`);
      const accountId = (await accountOf(w.db, userId)).id;
      await plan(accountId, 'pro');
      return { userId, accountId, siteId: await addSite(host, accountId) };
    },
    async reset() {
      await w.db.exec(`
        delete from public.changes;
        delete from public.incident_deliveries;
        delete from public.incidents;
        delete from public.client_alert_routes;
        delete from public.webhook_destinations;
        update public.seats s set status = 'active', removed_at = null, invited_email = u.email
          from public.users u where u.id = s.user_id;
        update public.sites set removed_at = null, client_name = null;
      `);
      await w.rows(`delete from public.sites where id <> $1 and id <> $2`, [
        w.siteId,
        other.siteId,
      ]);
    },
  };
}
