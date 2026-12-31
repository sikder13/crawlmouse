/**
 * One client site's alert route (issue #647): what a save may hold, whether an address may be stored,
 * and the reads and writes of `client_alert_routes`.
 *
 * Reads go through the caller's own session, whose column grants leave out the Vault secret ids. A
 * save is `save_client_alert_route`, after `save_webhook_destination` when it carries a webhook
 * address (docs/ops/vault-delivery-functions.md): the two keep each address in the Vault and give
 * back no secret. Where a function is missing the save answers `address_unavailable`. Saving sends
 * nothing to anyone.
 */
import { promises as dns } from 'node:dns';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { newToken } from '../account/tokens';
import { isSlackWebhook } from '../monitor/slack';
import { checkWebhookUrl, isPublicIp, WEBHOOK_URL_MAX } from '../monitor/webhook-url';

export const CONTACTS_MAX = 10;
export const CONTACT_LENGTH_MAX = 254;
export const CHANNEL_NAME_MAX = 80;
const LOOKUP_TIMEOUT_MS = 5_000;

/** A site's stored route as its form and its table row show it: no address, no secret's id. */
export interface ClientRouteRecord {
  siteId: string;
  host: string;
  /** Null where nothing was ever saved for the site. */
  route: {
    enabled: boolean;
    contacts: string[];
    slackLast4: string | null;
    slackLabel: string | null;
    webhookHost: string | null;
  } | null;
}

// ── What a save may hold ─────────────────────────────────────────────────────────────────────────

const Contact = z.string().trim().toLowerCase().max(CONTACT_LENGTH_MAX).pipe(z.email());
/** One line: a line break in an address or a name is refused, not trimmed away. */
const oneLine = z.string().regex(/^[^\u0000-\u001f\u007f]*$/);
const Contacts = z
  .array(oneLine.pipe(Contact))
  .max(CONTACTS_MAX)
  .transform((all) => [...new Set(all)]);

const RouteBody = z
  .strictObject({
    enabled: z.boolean().optional(),
    contacts: Contacts.optional(),
    slackWebhookUrl: oneLine.max(WEBHOOK_URL_MAX).optional(),
    slackLabel: oneLine.pipe(z.string().trim().max(CHANNEL_NAME_MAX)).optional(),
    clearSlack: z.boolean().optional(),
    webhookUrl: oneLine.max(WEBHOOK_URL_MAX).optional(),
    webhookDestinationId: z.uuid().optional(),
    clearWebhook: z.boolean().optional(),
  })
  .refine((b) => Object.keys(b).length > 0)
  .refine((b) => !(b.clearSlack && b.slackWebhookUrl))
  .refine((b) => [b.webhookUrl, b.webhookDestinationId, b.clearWebhook].filter(Boolean).length < 2);

export type RouteChange = z.infer<typeof RouteBody>;

const TICKS = ['enabled', 'clearSlack', 'clearWebhook'] as const;

/** A form's strings as the JSON body's fields: an unticked box is not sent, so it reads as false. */
function formFields(fields: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...fields };
  for (const name of TICKS) {
    if (!(name in fields)) out[name] = false;
    else if (fields[name] === 'on' || fields[name] === 'true') out[name] = true;
  }
  if (typeof fields.contacts === 'string')
    out.contacts = fields.contacts.split(',').filter((c) => !/^ *$/.test(c));
  // An empty address field keeps what is stored.
  for (const name of ['slackWebhookUrl', 'webhookUrl']) if (fields[name] === '') delete out[name];
  return out;
}

/** The change a body asks for, or null when any part of it is not accepted. */
export function readRouteChange(body: {
  kind: 'form' | 'json';
  fields: Readonly<Record<string, unknown>>;
}): RouteChange | null {
  const parsed = RouteBody.safeParse(body.kind === 'form' ? formFields(body.fields) : body.fields);
  return parsed.success ? parsed.data : null;
}

// ── Whether an address may be stored ─────────────────────────────────────────────────────────────

export type ResolveHost = (host: string) => Promise<readonly string[]>;

/** The system's lookup, given up after five seconds. */
export const systemResolver: ResolveHost = async (host) => {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('lookup timed out')), LOOKUP_TIMEOUT_MS);
  });
  try {
    const found = await Promise.race([dns.lookup(host, { all: true }), late]);
    return found.map((r) => r.address);
  } finally {
    clearTimeout(timer);
  }
};

/**
 * The address to store, or null when it is refused: `checkWebhookUrl`'s rule on the text, and every
 * address its name resolves to public. A name that does not resolve is refused.
 */
export async function storableAddress(text: string, resolve: ResolveHost): Promise<string | null> {
  const checked = checkWebhookUrl(text);
  if (!checked.ok) return null;
  const host = new URL(checked.url).hostname.replace(/\.+$/, '');
  let addresses: readonly string[];
  try {
    addresses = await resolve(host);
  } catch {
    return null;
  }
  return addresses.length > 0 && addresses.every(isPublicIp) ? checked.url : null;
}

/** The same for a client's Slack address, which must also be Slack's incoming-webhook form. */
export async function storableSlack(text: string, resolve: ResolveHost): Promise<string | null> {
  const url = text.trim();
  return isSlackWebhook(url) ? storableAddress(url, resolve) : null;
}

// ── Reads, through the caller's session ──────────────────────────────────────────────────────────

const SiteRow = z.object({ id: z.string(), host: z.string() });
const RouteRow = z.object({
  site_id: z.string(),
  enabled: z.boolean(),
  email_recipients: z.array(z.string()),
  slack_last4: z.string().nullable(),
  slack_channel_label: z.string().nullable(),
  webhook_destination_id: z.string().nullable(),
});
const HostRow = z.object({ id: z.string(), url_host: z.string() });

const failed = (what: string, error: { code?: string; message: string }): never => {
  throw new Error(`client routes: ${what} failed: ${error.code ?? ''} ${error.message}`);
};

/** The routes of the sites given, all of one account. */
async function routesOf(
  session: SupabaseClient,
  accountId: string,
  sites: readonly z.infer<typeof SiteRow>[],
): Promise<ClientRouteRecord[]> {
  if (sites.length === 0) return [];
  const read = await session
    .from('client_alert_routes')
    .select(
      'site_id, enabled, email_recipients, slack_last4, slack_channel_label, webhook_destination_id',
    )
    .eq('account_id', accountId)
    .in(
      'site_id',
      sites.map((s) => s.id),
    );
  if (read.error) failed('routes read', read.error);
  const rows = z.array(RouteRow).parse(read.data);
  const ids = rows.flatMap((r) => r.webhook_destination_id ?? []);
  const hosts = new Map<string, string>();
  if (ids.length > 0) {
    const found = await session
      .from('webhook_destinations')
      .select('id, url_host')
      .eq('account_id', accountId)
      .in('id', ids);
    if (found.error) failed('webhooks read', found.error);
    for (const w of z.array(HostRow).parse(found.data)) hosts.set(w.id, w.url_host);
  }
  const bySite = new Map(rows.map((r) => [r.site_id, r]));
  return sites.map(({ id, host }) => {
    const r = bySite.get(id);
    return {
      siteId: id,
      host,
      route: r
        ? {
            enabled: r.enabled,
            contacts: r.email_recipients,
            slackLast4: r.slack_last4,
            slackLabel: r.slack_channel_label,
            webhookHost: hosts.get(r.webhook_destination_id ?? '') ?? null,
          }
        : null,
    };
  });
}

/** Every live client site of the account the caller's seat covers, by host, with its route. */
export async function readClientRoutes(
  session: SupabaseClient,
  accountId: string,
): Promise<ClientRouteRecord[]> {
  const sites = await session
    .from('sites')
    .select('id, host')
    .eq('account_id', accountId)
    .is('removed_at', null)
    .is('staging_of_site_id', null)
    .order('host', { ascending: true });
  if (sites.error) failed('sites read', sites.error);
  return routesOf(session, accountId, z.array(SiteRow).parse(sites.data));
}

export async function readClientRoute(
  session: SupabaseClient,
  accountId: string,
  site: { id: string; host: string },
): Promise<ClientRouteRecord> {
  return (await routesOf(session, accountId, [site]))[0]!;
}

/** Who at one client is told of an alert, and whether its client alerts are on; null with no route. */
export async function readAlertContacts(
  session: SupabaseClient,
  accountId: string,
  siteId: string,
): Promise<{ enabled: boolean; contacts: string[] } | null> {
  const { data, error } = await session
    .from('client_alert_routes')
    .select('enabled, email_recipients')
    .eq('account_id', accountId)
    .eq('site_id', siteId)
    .maybeSingle();
  if (error) failed('contacts read', error);
  if (data === null) return null;
  const row = RouteRow.pick({ enabled: true, email_recipients: true }).parse(data);
  return { enabled: row.enabled, contacts: row.email_recipients };
}

// ── The save, as the service role ────────────────────────────────────────────────────────────────

export type SaveRefusal =
  | 'webhook_unknown'
  | 'webhook_address_refused'
  | 'address_unavailable'
  | 'agency_required'
  | 'invalid';
type Refused = { ok: false; code: SaveRefusal };
export type SaveOutcome = { ok: true } | Refused;

/** PostgREST's and Postgres's codes for a function that does not exist. */
const NO_FUNCTION = new Set(['PGRST202', '42883']);
/** The name a client's own webhook is stored under; the form does not ask for one. */
const WEBHOOK_LABEL = 'Client webhook';

/** Addresses that passed `storableSlack` and `storableAddress`; null where none was given. */
export interface CheckedAddresses {
  slack: string | null;
  webhook: string | null;
}

/** The caller's session, for reads, and the service role, for the two functions and the deletes. */
export interface SaveClients {
  session: SupabaseClient;
  admin: SupabaseClient;
}

/** What a function's error means to the caller; null for one that is a fault. */
function refusalOf(code: string, badInput: SaveRefusal): SaveRefusal | null {
  if (NO_FUNCTION.has(code)) return 'address_unavailable';
  if (code === '23514') return 'agency_required';
  return code === '22023' ? badInput : null;
}

/** A function's error as an outcome. Its message is left out: a database's text could quote an address. */
function refused(what: string, code: string, refusal: SaveRefusal | null): Refused {
  if (refusal === null) throw new Error(`client routes: ${what} failed: ${code}`);
  return { ok: false, code: refusal };
}

/**
 * Saves `change` as the site's route. The caller has established that the seat may change this
 * site's alerts and that the site is `accountId`'s; each statement here names both.
 *
 * A webhook address is stored first, because the route links the destination it becomes. When the
 * route is then not saved, a destination this save made is deleted; an address that replaced a stored
 * one stays replaced.
 */
export async function saveClientRoute(
  { session, admin }: SaveClients,
  accountId: string,
  siteId: string,
  change: RouteChange,
  addresses: CheckedAddresses,
): Promise<SaveOutcome> {
  if (change.webhookDestinationId !== undefined) {
    const own = await session
      .from('webhook_destinations')
      .select('id, site_id')
      .eq('id', change.webhookDestinationId)
      .eq('account_id', accountId)
      .maybeSingle();
    if (own.error) failed('webhook read', own.error);
    // The account's default webhook or this site's: another client's is refused like a stranger's.
    const row = own.data as { site_id: string | null } | null;
    if (row === null || (row.site_id !== null && row.site_id !== siteId))
      return { ok: false, code: 'webhook_unknown' };
  }

  const clearSlack = change.clearSlack === true;
  // The function reads null as "keep", so an emptied name stays until its Slack address goes.
  const label = clearSlack ? null : change.slackLabel || null;
  let enabled = change.enabled ?? null;
  let linked: string | null = null;
  const labelAlone = label !== null && addresses.slack === null;
  if (enabled === null || labelAlone || change.clearWebhook) {
    const before = await storedRoute(session, accountId, siteId);
    // The function refuses a channel's name without its address; here that is before any write.
    if (labelAlone && before?.slack_last4 == null) return { ok: false, code: 'invalid' };
    // A first save that does not say leaves client alerts off; the function would turn them on.
    if (before === null) enabled ??= false;
    linked = before?.webhook_destination_id ?? null;
  }

  let hook: SavedWebhook | null = null;
  if (addresses.webhook !== null) {
    const saved = await saveWebhook({ session, admin }, accountId, siteId, addresses.webhook);
    if (!saved.ok) return saved;
    hook = saved.hook;
  }

  const { error } = await admin.rpc('save_client_alert_route', {
    p_account: accountId,
    p_site: siteId,
    p_client_label: null,
    p_slack_url: addresses.slack,
    p_slack_channel_label: label,
    p_clear_slack: clearSlack,
    p_enabled: enabled,
    p_email_recipients: change.contacts ?? null,
    p_webhook_destination_id: hook?.id ?? change.webhookDestinationId ?? null,
    p_clear_webhook: change.clearWebhook === true,
  });
  if (error) {
    if (hook?.created) await deleteWebhook(admin, accountId, siteId, hook.id);
    const gone = error.code === 'P0002' && change.webhookDestinationId !== undefined;
    return refused(
      'saving a route',
      error.code,
      gone ? 'webhook_unknown' : refusalOf(error.code, 'invalid'),
    );
  }

  if (change.clearWebhook && linked !== null) {
    // This site's own webhook goes with its secrets; the account's default is only unlinked.
    const { error: left } = await deleteWebhook(admin, accountId, siteId, linked);
    if (left) failed('webhook delete', left);
  }
  return { ok: true };
}

interface SavedWebhook {
  id: string;
  created: boolean;
}
const SavedWebhookRow = z.object({ id: z.string(), created: z.boolean() });

/**
 * Stores `url` as the site's own webhook. A new one gets a signing secret made here and given to
 * nobody; a stored one keeps its secret, its name and its switch.
 */
async function saveWebhook(
  { session, admin }: SaveClients,
  accountId: string,
  siteId: string,
  url: string,
): Promise<{ ok: true; hook: SavedWebhook } | Refused> {
  const own = await session
    .from('webhook_destinations')
    .select('label')
    .eq('account_id', accountId)
    .eq('site_id', siteId)
    .maybeSingle();
  if (own.error) failed('webhook read', own.error);
  const stored = own.data as { label: string } | null;
  const { data, error } = await admin.rpc('save_webhook_destination', {
    p_account: accountId,
    p_site: siteId,
    p_label: stored?.label ?? WEBHOOK_LABEL,
    p_url: url,
    p_signing_secret: stored ? null : newToken(),
  });
  if (error)
    return refused(
      'storing a webhook',
      error.code,
      refusalOf(error.code, 'webhook_address_refused'),
    );
  return { ok: true, hook: SavedWebhookRow.parse(data) };
}

/** Deletes a webhook of this site's own; the table's trigger removes its two secrets. */
const deleteWebhook = (admin: SupabaseClient, accountId: string, siteId: string, id: string) =>
  admin
    .from('webhook_destinations')
    .delete()
    .eq('id', id)
    .eq('account_id', accountId)
    .eq('site_id', siteId);

interface StoredRoute {
  slack_last4: string | null;
  webhook_destination_id: string | null;
}

async function storedRoute(
  session: SupabaseClient,
  accountId: string,
  siteId: string,
): Promise<StoredRoute | null> {
  const { data, error } = await session
    .from('client_alert_routes')
    .select('slack_last4, webhook_destination_id')
    .eq('account_id', accountId)
    .eq('site_id', siteId)
    .maybeSingle();
  if (error) failed('route read', error);
  return data as StoredRoute | null;
}

// ── Where an alert goes ──────────────────────────────────────────────────────────────────────────

/** Where alerts can go. `slack` and `webhook` are the ids of stored destinations, never addresses. */
export interface Destinations {
  slack: string | null;
  webhook: string | null;
  contacts: readonly string[];
}

export interface StoredDestinations extends Destinations {
  accountId: string;
  siteId: string | null;
  clientKey: string | null;
  enabled: boolean;
}

/**
 * Where one site's alerts go: its own route, else its client's group route, else the account's
 * default, each only when it is on and of the site's own account. A route with no Slack and no
 * webhook uses the account's default channel, and its contacts are told besides. Pure; the incident
 * sender asks it for each message (monitor/incident-delivery.ts, `destinationsOf`).
 */
export function resolveDestinations(
  site: { id: string; accountId: string; clientName: string | null },
  routes: readonly StoredDestinations[],
  accountDefault: Destinations & { accountId: string },
): Destinations & { from: 'site' | 'client' | 'default' } {
  const own = routes.filter((r) => r.enabled && r.accountId === site.accountId);
  const key = site.clientName?.trim().toLowerCase() || null;
  const bySite = own.find((r) => r.siteId === site.id);
  const route = bySite ?? own.find((r) => key !== null && r.clientKey === key);
  const fallback: Destinations =
    accountDefault.accountId === site.accountId
      ? accountDefault
      : { slack: null, webhook: null, contacts: [] };
  if (!route)
    return {
      from: 'default',
      slack: fallback.slack,
      webhook: fallback.webhook,
      contacts: fallback.contacts,
    };
  const channel = route.slack !== null || route.webhook !== null ? route : fallback;
  return {
    from: bySite ? 'site' : 'client',
    slack: channel.slack,
    webhook: channel.webhook,
    contacts: route.contacts,
  };
}
