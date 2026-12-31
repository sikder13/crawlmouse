/**
 * An agency client's part in an incident's messages (issue #749): what is read of the client's alert
 * routes, and whom they add. incident-delivery.ts sends; `resolveDestinations` (agency/client-routes.ts)
 * chooses the route.
 *
 * - The agency's own people are told as without a route. A route adds the client's contacts, and its own
 *   Slack or webhook takes the place of the account's channel.
 * - A route's Slack address is read by `read_client_slack_for_sending`, and used only when the route it
 *   names is the one chosen. One that cannot be read is stored as a failure; the account's channel is
 *   not used in its place.
 * - A contact who holds an active seat is told as that seat or not at all, so a route neither widens a
 *   scoped seat nor undoes its unsubscribe.
 * - The client has one row of its own, `client_not_told`, stored when nothing of the client's was told.
 *   When the routes cannot be read the row is the failure, and the client is sent nothing.
 *
 * Each read names the account, and the site or its client. No address or URL is logged, or put in an
 * error or a label.
 */
import 'server-only';
import { createHmac } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Destinations, StoredDestinations } from '../agency/client-routes';
import type { Delivery, DeliveryChannel } from '../record/read-deliveries';
import { emailDestinationHash, slackDestinationHash } from './alerts';
import {
  atLeast,
  emailLabel,
  sameDestination,
  slackLabel,
  type Destination,
  type NotSent,
  type Resolved,
} from './delivery-rules';
import type { Reachable, SiteReach } from './incident-delivery';
import { LEVELS, type Level } from './incidents';
import { inLists, pagedRows } from './paged';
import { isSlackWebhook } from './slack';
import { checkWebhookUrl } from './webhook-url';

/** The id `resolveDestinations` is given for the account's own Slack; a route's is the route's id. */
const ACCOUNT_SLACK = 'account';

export const CLIENT_NOT_TOLD: NotSent = { status: 'suppressed', reason: 'client_not_told' };
export const ROUTE_UNREADABLE: NotSent = { status: 'failed', reason: 'client_route_unreadable' };
export const SLACK_UNREADABLE: NotSent = { status: 'failed', reason: 'client_slack_unreadable' };
/** A contact who holds a seat whose own settings or sites leave this message out. */
const SEAT_NOT_TOLD: NotSent = { status: 'suppressed', reason: 'seat_not_told' };
export const WEBHOOK_OFF: NotSent = { status: 'suppressed', reason: 'webhook_off' };
/** The account's own webhook, when it could not be read and the account has no client routing. */
export const WEBHOOK_UNREADABLE: NotSent = { status: 'failed', reason: 'destination_unreadable' };

export interface ClientSite {
  id: string;
  accountId: string;
  clientName: string | null;
}

export interface ClientRoute extends StoredDestinations {
  id: string;
  minLevel: Level;
  slackChannel: string | null;
}

/** What `resolveDestinations` chooses from for one site of an Agency account. */
export interface ClientReach {
  site: ClientSite;
  /** The site's own route and its client's, on or off. */
  routes: ClientRoute[];
  accountDefault: Destinations & { accountId: string };
  /** The client itself, for the row that says it was not told. */
  itself: Destination;
  /** Where each route's Slack is named when its address could not be read, by the route's id. */
  slackRows: ReadonlyMap<string, Destination>;
  /** Contacts who hold an active seat of the account, by address. */
  seated: ReadonlyMap<string, Destination>;
  /** The channels whose client addresses could not be read this time. */
  unread: ReadonlySet<DeliveryChannel>;
}

type Chosen = Destinations & { from: 'site' | 'client' | 'default' };

const bare = ({ channel, destination_hash, destination_label }: Destination): Destination => ({
  channel,
  destination_hash,
  destination_label,
});

/** The route a choice came from; null for the account's default. */
export const routeOf = ({ routes }: ClientReach, { from }: Chosen): ClientRoute | null =>
  from === 'default'
    ? null
    : (routes.find((r) => r.enabled && (r.siteId !== null) === (from === 'site')) ?? null);

/** Whether the chosen route has this message sent to the client: its level, and a rule that is on. */
export const takes = (route: ClientRoute, channels: SiteReach['channels'], level: Level) =>
  channels.size > 0 && atLeast(level, route.minLevel);

/** The destinations of a message about a client's site, the agency's own people first. */
export function routedDestinations(
  { everyone, channels }: Pick<SiteReach, 'everyone' | 'channels'>,
  client: ClientReach,
  chosen: Chosen,
): Resolved[] {
  const route = routeOf(client, chosen);
  const mailed = channels.has('email');
  const to: Resolved[] = everyone
    .filter((r) => r.channel === 'email' && r.seatId !== null && mailed)
    .map(bare);
  const webhook = everyone.find(
    (r) => r.channel === 'webhook' && r.webhookId === chosen.webhook && channels.size > 0,
  );

  if (route !== null && (route.slack !== null || route.webhook !== null)) {
    if (route.slack !== null) {
      const slack = everyone.find((r) => r.channel === 'slack' && r.routeId === chosen.slack);
      const row = slack ?? client.slackRows.get(route.id)!;
      to.push({ ...bare(row), client: true, ...(slack ? {} : { notSent: SLACK_UNREADABLE }) });
    }
    if (webhook?.channel === 'webhook') {
      const off = webhook.usable ? {} : { notSent: WEBHOOK_OFF };
      to.push({ ...bare(webhook), client: true, ...off });
    }
  } else {
    const slack = everyone.find((r) => r.channel === 'slack' && r.routeId === null);
    if (chosen.slack !== null && slack && channels.has('slack')) to.push(bare(slack));
    if (webhook) to.push(bare(webhook));
  }

  for (const address of route === null ? [] : chosen.contacts) {
    const seat = client.seated.get(address);
    if (seat) {
      const told = mailed && everyone.some((r) => sameDestination(r, seat));
      to.push({ ...bare(seat), client: true, ...(told ? {} : { notSent: SEAT_NOT_TOLD }) });
      continue;
    }
    const contact = everyone.find((r) => r.channel === 'email' && r.client && r.email === address);
    if (contact) to.push({ ...bare(contact), client: true });
  }

  const why = client.unread.has('email') ? ROUTE_UNREADABLE : CLIENT_NOT_TOLD;
  to.push({ ...client.itself, client: true, ifUntold: true, notSent: why });
  return to;
}

/**
 * The same destinations, held to what an earlier call for this message stored, since routes can change
 * between two: a client stored as not told stays so, and a message that has used the account's channel
 * or the client's does not then use the other.
 */
export function asStored(to: readonly Resolved[], stored: readonly Destination[]): Resolved[] {
  const itself = to.find((d) => d.ifUntold);
  const isStored = (d: Destination) => stored.some((s) => sameDestination(s, d));
  const kept = itself && isStored(itself) ? to.filter((d) => !d.client || d.ifUntold) : [...to];
  const onChannel = (d: Destination) => d.channel !== 'email';
  const other =
    itself !== undefined &&
    stored.some(onChannel) &&
    !kept.some((d) => onChannel(d) && isStored(d));
  return other ? kept.filter((d) => !onChannel(d)) : kept;
}

/**
 * Whether the client was sent this message, or may still be. A stored destination nobody can now name is
 * taken for the client's, so that no row says it was not told when it may have been.
 */
export function clientTold(
  stored: readonly Delivery[],
  to: readonly Resolved[],
  everyone: readonly Reachable[],
): boolean {
  return stored.some((row) => {
    const waits = row.status === 'pending' || row.next_retry_at !== null;
    if (row.status !== 'sent' && !waits) return false;
    if (to.some((d) => d.client && !d.ifUntold && sameDestination(d, row))) return true;
    const who = everyone.find((r) => sameDestination(r, row));
    return who === undefined || who.client === true;
  });
}

// ── What is read ─────────────────────────────────────────────────────────────────────────────────

const RouteRow = z.object({
  id: z.string(),
  account_id: z.string(),
  site_id: z.string().nullable(),
  client_key: z.string().nullable(),
  enabled: z.boolean(),
  min_level: z.enum(LEVELS),
  email_recipients: z.array(z.string()),
  slack_last4: z.string().nullable(),
  slack_channel_label: z.string().nullable(),
  webhook_destination_id: z.string().nullable(),
});
const ROUTE_COLUMNS = Object.keys(RouteRow.shape).join(', ');

const WebhookRow = z.object({
  id: z.string(),
  site_id: z.string().nullable(),
  url_host: z.string(),
  enabled: z.boolean(),
  include_recovery: z.boolean(),
});
const WEBHOOK_COLUMNS = Object.keys(WebhookRow.shape).join(', ');

const SlackRow = z.object({
  route_id: z.string(),
  account_id: z.string(),
  site_id: z.string(),
  slack_url: z.string(),
});

const normalized = (address: string) => address.trim().toLowerCase();

const check = (what: string, error: { code?: string } | null): void => {
  if (error) throw new Error(`client routing: ${what}: ${error.code ?? 'error'}`);
};

const hmac = (pepper: string, value: string) =>
  createHmac('sha256', pepper).update(value).digest('hex');

/** A webhook as its delivery rows name it: by its id, so the hash outlives a new URL. */
export const webhookDestinationHash = (pepper: string, webhookId: string) =>
  hmac(pepper, `alert-webhook:${webhookId}`);

async function routesFor(sb: SupabaseClient, site: ClientSite): Promise<ClientRoute[]> {
  const key = site.clientName === null ? '' : normalized(site.clientName);
  const of = (column: 'site_id' | 'client_key', value: string) =>
    sb
      .from('client_alert_routes')
      .select(ROUTE_COLUMNS)
      .eq('account_id', site.accountId)
      .eq(column, value);
  const reads = [
    await of('site_id', site.id),
    ...(key === '' ? [] : [await of('client_key', key)]),
  ];
  return reads.flatMap(({ data, error }) => {
    check('reading routes', error);
    return z
      .array(RouteRow)
      .parse(data ?? [])
      .map((r) => ({
        id: r.id,
        accountId: r.account_id,
        siteId: r.site_id,
        clientKey: r.client_key,
        enabled: r.enabled,
        minLevel: r.min_level,
        contacts: [...new Set(r.email_recipients.map(normalized))],
        slack: r.slack_last4 === null ? null : r.id,
        slackChannel: r.slack_channel_label,
        webhook: r.webhook_destination_id,
      }));
  });
}

type Webhook = z.infer<typeof WebhookRow>;

const webhooksOf = (sb: SupabaseClient, accountId: string) =>
  sb.from('webhook_destinations').select(WEBHOOK_COLUMNS).eq('account_id', accountId);

/** The account's own webhook, when it is on: the table holds one row for all of an account's sites. */
async function ownWebhook(sb: SupabaseClient, accountId: string): Promise<Webhook[]> {
  const { data, error } = await webhooksOf(sb, accountId).is('site_id', null).eq('enabled', true);
  check('reading the account webhook', error);
  return z.array(WebhookRow).parse(data ?? []);
}

/** The account's own webhook when it is on, and those the routes link. The address is not read. */
async function webhooksFor(
  sb: SupabaseClient,
  site: ClientSite,
  routes: readonly ClientRoute[],
): Promise<{ own: string | null; rows: Webhook[] }> {
  const mine = await ownWebhook(sb, site.accountId);
  const linked = [...new Set(routes.flatMap((r) => r.webhook ?? []))];
  const theirs = linked.length === 0 ? null : await webhooksOf(sb, site.accountId).in('id', linked);
  check('reading the routes’ webhooks', theirs?.error ?? null);
  const others = z.array(WebhookRow).parse(theirs?.data ?? []);
  const rows = [...mine, ...others.filter((o) => !mine.some((m) => m.id === o.id))];
  return { own: mine[0]?.id ?? null, rows };
}

const reachableWebhook = (pepper: string, siteId: string, w: Webhook): Reachable => ({
  channel: 'webhook',
  destination_hash: webhookDestinationHash(pepper, w.id),
  destination_label: w.url_host.length <= 120 ? w.url_host : null,
  webhookId: w.id,
  // Another site's own webhook is not this one's, whichever route links it.
  usable: w.enabled && (w.site_id === null || w.site_id === siteId),
  includeRecovery: w.include_recovery,
});

/**
 * The account's own webhook as it can be reached about a site, for an account without client routing
 * (issue #776). Empty when it has none or it is off.
 */
export async function accountWebhook(
  sb: SupabaseClient,
  { id, accountId }: Pick<ClientSite, 'id' | 'accountId'>,
  pepper: string,
): Promise<Reachable[]> {
  return (await ownWebhook(sb, accountId)).map((w) => reachableWebhook(pepper, id, w));
}

/** The addresses of the account's active seats, whatever their scope and settings. */
async function seatAddresses(sb: SupabaseClient, accountId: string): Promise<Set<string>> {
  const seats = await pagedRows<{ user_id: string | null }>('client routing: seats', (from, to) =>
    sb
      .from('seats')
      .select('user_id')
      .eq('account_id', accountId)
      .eq('status', 'active')
      .order('id')
      .range(from, to),
  );
  const addresses = new Set<string>();
  for (const ids of inLists(seats.flatMap((s) => s.user_id ?? []))) {
    const { data, error } = await sb.from('users').select('email').in('id', ids);
    check('reading the seats’ addresses', error);
    for (const { email } of (data ?? []) as { email: string | null }[]) {
      if (email !== null) addresses.add(normalized(email));
    }
  }
  return addresses;
}

/**
 * The Slack address of the route that is on for the site, with that route's id. Null when there is none
 * or it is not Slack's form.
 */
async function slackFor(
  sb: SupabaseClient,
  site: ClientSite,
): Promise<{ routeId: string; url: string } | null> {
  const { data, error } = await sb.rpc('read_client_slack_for_sending', {
    p_account: site.accountId,
    p_site: site.id,
  });
  check('reading a client Slack address', error);
  const row = SlackRow.safeParse((data as unknown[] | null)?.[0]).data;
  if (!row || row.account_id !== site.accountId || row.site_id !== site.id) return null;
  if (!checkWebhookUrl(row.slack_url).ok || !isSlackWebhook(row.slack_url)) return null;
  return { routeId: row.route_id, url: row.slack_url };
}

/**
 * The client's part of what can be reached about a site of an Agency account. `accountSlack`: whether
 * the account has a Slack address. `mails`: whether email can be sent. A read that fails is answered in
 * `unread`, and never thrown: the agency's own people are told without it.
 */
export async function clientReach(
  sb: SupabaseClient,
  site: ClientSite,
  { pepper, accountSlack, mails }: { pepper: string; accountSlack: boolean; mails: boolean },
): Promise<{ client: ClientReach; reachable: Reachable[] }> {
  const nothing: ClientReach = {
    site,
    routes: [],
    accountDefault: {
      accountId: site.accountId,
      slack: accountSlack ? ACCOUNT_SLACK : null,
      webhook: null,
      contacts: [],
    },
    itself: {
      channel: 'email',
      destination_hash: hmac(pepper, `alert-client:${site.id}`),
      destination_label: 'The client',
    },
    slackRows: new Map(),
    seated: new Map(),
    unread: new Set(),
  };
  let routes: ClientRoute[];
  let webhooks: Awaited<ReturnType<typeof webhooksFor>>;
  let seats: Set<string>;
  try {
    routes = await routesFor(sb, site);
    webhooks = await webhooksFor(sb, site, routes);
    const contacts = routes.some((r) => r.contacts.length > 0);
    seats = contacts ? await seatAddresses(sb, site.accountId) : new Set();
  } catch {
    const unread = new Set<DeliveryChannel>(['email', 'slack', 'webhook']);
    return { client: { ...nothing, unread }, reachable: [] };
  }

  const reachable: Reachable[] = [];
  const unread = new Set<DeliveryChannel>();
  if (routes.some((r) => r.enabled && r.slack !== null)) {
    try {
      const slack = await slackFor(sb, site);
      if (slack !== null) {
        const { slackChannel = null } = routes.find((r) => r.id === slack.routeId) ?? {};
        reachable.push({
          channel: 'slack',
          destination_hash: slackDestinationHash(pepper, slack.url),
          destination_label: slackLabel(slackChannel),
          client: true,
          ...slack,
        });
      }
    } catch {
      unread.add('slack');
    }
  }
  const linked = new Set(routes.map((r) => r.webhook));
  for (const w of webhooks.rows) {
    reachable.push({
      ...reachableWebhook(pepper, site.id, w),
      ...(linked.has(w.id) && w.id !== webhooks.own ? { client: true } : {}),
    });
  }

  const seated = new Map<string, Destination>();
  for (const address of new Set(routes.flatMap((r) => r.contacts))) {
    const to: Destination = {
      channel: 'email',
      destination_hash: emailDestinationHash(pepper, [address]),
      destination_label: emailLabel(address),
    };
    if (seats.has(address)) seated.set(address, to);
    else if (mails) {
      reachable.push({ ...to, channel: 'email', seatId: null, email: address, client: true });
    }
  }
  const slackRows = routes.map((r): [string, Destination] => [
    r.id,
    {
      channel: 'slack',
      destination_hash: hmac(pepper, `alert-client-slack:${r.id}`),
      destination_label: slackLabel(r.slackChannel),
    },
  ]);
  return {
    client: {
      ...nothing,
      routes,
      accountDefault: { ...nothing.accountDefault, webhook: webhooks.own },
      slackRows: new Map(slackRows),
      seated,
      unread,
    },
    reachable,
  };
}
