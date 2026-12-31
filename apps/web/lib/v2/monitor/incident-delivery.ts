/**
 * Sends what an incident has to say (issue #697): the urgent message when it opens and the recovery
 * message when it ends. `crawlmouse.incident.deliver` (inngest/incidents.ts) calls it.
 *
 * `deliver(accountId, incidentId)` reads the incident as it is stored and does what that state asks:
 *
 * | State                             | What is sent                                                 |
 * | --------------------------------- | ------------------------------------------------------------ |
 * | urgent and open                   | `opened`, to each destination of each channel set for the site |
 * | urgent and over the daily cap     | nothing; a `suppressed` row, `daily_cap`, per destination    |
 * | urgent and recovered              | `recovered`, to each destination with a `sent` row for it    |
 * | accepted, superseded, other level | nothing, and no row                                          |
 *
 * An Agency client's alert route adds the client's contacts and may name the channel
 * (client-routing-delivery.ts, issue #749). A Pro account's own webhook is told whenever a rule that is
 * on for the site names a channel, as an Agency account's is (issue #776). A webhook is sent by
 * incident-webhook.ts (issue #754), and one that is not sent has its message go nowhere else. It is
 * stored as `webhook_switch_off` while the account's webhook switch is off, and as
 * `webhook_not_connected` when no sender is given. It is tried again only after a 429 or a 5xx answer.
 *
 * - The same state delivered again finds its rows by their idempotency keys, and a row is claimed for
 *   one try at a time, so a second call sends only what failed and is due again (`again` says when).
 * - A try whose answer never came back is not repeated, since the message may have gone out.
 * - The switches, the site and the account's tier are read again before each message, and the switches
 *   once more after its claim. A row claimed when they went off stays `pending` and is not retried.
 * - Nothing is sent while `INCIDENT_PAGE_READY` is false, and no email without the incident's links.
 *
 * The daily cap (`dailyCap`): the first row stored for an urgent incident takes one of three ids made
 * from its site, the UTC day it opened and a number. The table's primary key lets one row have each id,
 * so three incidents a day can hold one, whatever runs at once. An incident with none is not sent.
 */
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { stableId } from '@crawlmouse/engine/v2/pipeline';
import { effectiveTier } from '../../entitlement-v2';
import { resolveDestinations as chooseRoute } from '../agency/client-routes';
import { hashMailAddress, mailPepper } from '../mail/address-hash';
import { unsubscribeHeaders } from '../mail/headers';
import { supabaseMailLedger } from '../mail/ledger';
import { addressStopLinks, mailUrl, unsubscribeLinks, type UnsubscribeLinks } from '../mail/links';
import { MailRetry, send, type MailDeps } from '../mail/send';
import { incidentAlertTemplate } from '../mail/templates/incident-alert';
import { incidentRecoveryTemplate } from '../mail/templates/incident-recovery';
import { resendTransport } from '../mail/transport';
import type { RenderedMail } from '../mail/types';
import { linkSecret } from '../mail/unsubscribe-token';
import { ACCOUNT_CLOCK_COLUMNS, clockFromAccountRow } from '../pipeline/account-clock';
import { supabaseDeliveryRows } from '../record/delivery-rows';
import {
  readDeliveries,
  type Delivery,
  type DeliveryChannel,
  type DeliveryRows,
} from '../record/read-deliveries';
import { incidentSwitches } from '../sprint-flags';
import type { AlertRuleInput } from './alert-rules';
import { emailDestinationHash, slackDestinationHash } from './alerts';
import { supabaseAlertStore, zoneOrUtc } from './alerts-store';
import {
  accountWebhook,
  asStored,
  clientReach,
  clientTold,
  ROUTE_UNREADABLE,
  routedDestinations,
  routeOf,
  SLACK_UNREADABLE,
  takes,
  WEBHOOK_OFF,
  WEBHOOK_UNREADABLE,
  type ClientReach,
} from './client-routing-delivery';
import {
  deliveryRow,
  emailLabel,
  LEVEL_DELIVERY,
  planOpened,
  planRecovered,
  sameDestination,
  slackLabel,
  type Destination,
  type NotSent,
  type PlannedDelivery,
  type Resolved,
} from './delivery-rules';
import { howSeen, type FiveParts } from './five-parts';
import { readCauseKey } from './incident-engine';
import { NO_DELIVERY, type DeliveryPorts } from './incident-functions';
import { incidentWebhook, webhooksOnFor } from './incident-webhook';
import type { Level } from './incidents';
import {
  incidentsOn,
  incidentStore,
  type IncidentGate,
  type IncidentStore,
  type TryOutcome,
} from './incidents-store';
import { utcDay } from './look-store';
import { pagedRows } from './paged';
import { supabaseSentinelStore } from './sentinel-store';
import type { SentinelStore, WatchableSite } from './sentinel-work';
import { isSlackWebhook, slackIncidentText, slackPoster, type PostSlack } from './slack';
import { webhookPoster } from './webhook-post';
import { checkWebhookUrl } from './webhook-url';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Whether `/alerts/<id>`, where each message links, answers its `confirm` links. It does. The switches
 * still control sending: with V2_MONITORING_ENGINE or V2_INCIDENT_ALERTS off, nothing is sent.
 */
export const INCIDENT_PAGE_READY: boolean = true;

/** Urgent incidents told per site and UTC day. */
export const URGENT_PER_DAY = 3;

/** Minutes until a failed try is due again, by how many were made. */
const RETRY_MINUTES = [3, 10, 30, 60];
const MINUTE = 60_000;
/** A try still without an answer after this long is taken for one whose process died. */
const UNDER_WAY_MS = 10 * MINUTE;

/**
 * A destination that can be sent to now, with the address its row does not hold. A webhook's address is
 * its sender's to read.
 */
export type Reachable = Destination & {
  /** An agency client's own, by one of its routes. */
  client?: true;
} & (
    | { channel: 'email'; /** Null for a client's contact. */ seatId: string | null; email: string }
    | { channel: 'slack'; /** Null for the account's own. */ routeId: string | null; url: string }
    | { channel: 'webhook'; webhookId: string; usable: boolean; includeRecovery?: boolean }
  );

export interface SiteReach {
  /** The account's zone, for the times a message says. */
  zone: string;
  /**
   * Everyone who can be told about the site, whether or not their channel is set for it, the agency's
   * own first. A client's contacts are here while their route is stored, on or off, so that one who was
   * told of a problem can be told that it ended.
   */
  everyone: Reachable[];
  /** The channels its enabled alert rules name. */
  channels: ReadonlySet<DeliveryChannel>;
  /** The client's alert routes; null for an account that is not on Agency. */
  client: ClientReach | null;
  /** A Pro account's own webhook could not be read this time; of an Agency account, `client` says. */
  webhookUnread: boolean;
}

/** What a template is given: enough for the templates on main and for the revised ones (#680). */
export interface IncidentMail {
  host: string;
  siteId: string;
  incidentId: string;
  level: Level;
  condition: 'block' | 'text_loss';
  what: { condition: 'block'; crawler: string } | { condition: 'text_loss'; page: string };
  openedAt: string;
  zone: string;
  parts: FiveParts;
  source: string | null;
  unsubscribeUrl: string;
}

export interface IncidentTemplates {
  opened(input: IncidentMail): RenderedMail;
  recovered(input: IncidentMail & { recoveredAt: string }): RenderedMail;
}

export interface DailyCap {
  /** Stores an urgent incident's first row as one of the day's three; `full` when it is not one. */
  take(first: PlannedDelivery, openedAt: string, at: string): Promise<'told' | 'full' | 'off'>;
}

export interface IncidentDeliveryDeps {
  /** Whether both switches are on for anyone, asked before anything is read. */
  enabled(): boolean;
  /** Whether both switches are on for the account. */
  on(accountId: string): Promise<boolean>;
  now(): number;
  pageReady: boolean;
  sites: Pick<SentinelStore, 'watchableSite'>;
  store(accountId: string): Pick<IncidentStore, 'incident' | 'addDelivery' | 'claim' | 'settle'>;
  deliveries(accountId: string): DeliveryRows;
  cap(accountId: string): DailyCap;
  reach(accountId: string, siteId: string): Promise<SiteReach>;
  /** `resolveDestinations` says who is told; `sendWebhook` is called for a webhook alone. */
  delivery: DeliveryPorts;
  mail: MailDeps;
  /** EMAIL_LINK_SECRET, or null when unset: then no email is sent. */
  linkSecret: string | null;
  unsubscribeLinks(secret: string, seatId: string, now: Date): UnsubscribeLinks;
  /** The provider's id of an email sent under a key, for the row a bounce is matched to. */
  providerId(key: string): Promise<string | null>;
  templates: IncidentTemplates;
  postSlack: PostSlack;
}

export type Delivered =
  | { skip: string }
  | {
      sent: number;
      failed: number;
      suppressed: number;
      /** When to call again for what may still be sent; null when nothing waits. */
      again: string | null;
    };

type Skip = { skip: string };

/** A Pro account's own webhook could not be read, so who is told is not all known. */
class WebhookUnread extends Error {
  /** `others`: those who can be told without it. */
  constructor(readonly others: Resolved[] = []) {
    super('incident delivery: reading the account webhook');
  }
}

/** The incident's page, and the two links that ask its reader to confirm. They carry no token. */
export function incidentLinks(incidentId: string) {
  const page = mailUrl(`/alerts/${incidentId}`);
  return {
    page,
    acknowledge: `${page}?confirm=acknowledge`,
    intended: `${page}?confirm=intended`,
  };
}

/** What an urgent incident is about, from its cause key; null for a key that is not an urgent one's. */
function whatOf(causeKey: string): IncidentMail['what'] | null {
  const key = readCauseKey(causeKey);
  if (key?.[0] === 'text') return { condition: 'text_loss', page: key[3] };
  if (key?.[0] !== 'blocked') return null;
  const [first, ...more] = key[2];
  const crawler = more.length > 0 ? `${first} and ${more.length} more` : first!;
  return { condition: 'block', crawler };
}

/** Whether a rendered mail links to the incident as its kind must. */
function linksToIncident(mail: RenderedMail, incidentId: string, recovered: boolean): boolean {
  const { page, acknowledge, intended } = incidentLinks(incidentId);
  const wanted = recovered ? [page] : [page, acknowledge, intended];
  return wanted.every((url) => mail.html.includes(`"${url}"`) && mail.text.includes(url));
}

const WEBHOOK_NOT_CONNECTED: NotSent = { status: 'suppressed', reason: 'webhook_not_connected' };
const WEBHOOK_SWITCH_OFF: NotSent = { status: 'suppressed', reason: 'webhook_switch_off' };
/** A webhook saved with recoveries off is not told of the recovery. */
const RECOVERY_OFF: NotSent = { status: 'suppressed', reason: 'recovery_off' };
const DAILY_CAP: NotSent = { status: 'suppressed', reason: 'daily_cap' };
/** Told before, and since unsubscribed, taken off the account or its route, or moved elsewhere. */
const RECIPIENT_GONE: NotSent = { status: 'suppressed', reason: 'recipient_gone' };

/** A code as a delivery row may hold it. */
const token = (code: string): string | null => (/^[a-z0-9_]{1,40}$/.test(code) ? code : null);

export function incidentDelivery(deps: IncidentDeliveryDeps) {
  const iso = (ms = deps.now()) => new Date(ms).toISOString();

  /** Why none of these plans' webhooks is sent; undefined when they may be, or there are none. */
  async function webhooksHeld(
    accountId: string,
    plans: readonly PlannedDelivery[],
  ): Promise<NotSent | undefined> {
    if (!plans.some((plan) => plan.channel === 'webhook')) return undefined;
    const { sendWebhook, webhooksOn } = deps.delivery;
    if (sendWebhook === NO_DELIVERY.sendWebhook) return WEBHOOK_NOT_CONNECTED;
    return webhooksOn && !(await webhooksOn(accountId)) ? WEBHOOK_SWITCH_OFF : undefined;
  }

  /** The site, while its account may be told about it; else why not. */
  async function live(accountId: string, siteId: string): Promise<WatchableSite | Skip> {
    if (!deps.enabled()) return { skip: 'off' };
    const site = await deps.sites.watchableSite(siteId);
    if (site === null || site.account.id !== accountId) return { skip: 'not_watched' };
    const tier = effectiveTier(clockFromAccountRow(site.account), new Date(deps.now()));
    if (tier === 'free') return { skip: 'free' };
    return (await deps.on(accountId)) ? site : { skip: 'off' };
  }

  const failed = (reason: string, attempts: number, retry: boolean, code = reason): TryOutcome => {
    const wait = retry ? RETRY_MINUTES[attempts - 1] : undefined;
    const status = /_([1-5]\d\d)$/.exec(code)?.[1];
    return {
      status: 'failed',
      reason: token(reason) ?? 'send_failed',
      error_code: token(code),
      http_status: status === undefined ? null : Number(status),
      next_retry_at: wait === undefined ? null : iso(deps.now() + wait * MINUTE),
    };
  };

  async function sendEmail(
    to: Extract<Reachable, { channel: 'email' }>,
    { idempotency_key: key, account_id }: PlannedDelivery,
    mail: Omit<IncidentMail, 'unsubscribeUrl'>,
    recoveredAt: string | null,
    attempts: number,
  ): Promise<TryOutcome> {
    const now = new Date(deps.now());
    // A client's contact has no seat: the link stops mail to the address itself.
    const links =
      to.seatId === null
        ? addressStopLinks(deps.linkSecret!, hashMailAddress(deps.mail.pepper!, to.email), now)
        : deps.unsubscribeLinks(deps.linkSecret!, to.seatId, now);
    const input = { ...mail, unsubscribeUrl: links.page };
    let outcome;
    try {
      outcome = await send(deps.mail, {
        kind: 'alert',
        to: to.email,
        idempotencyKey: key,
        accountId: account_id,
        render: async () => {
          const rendered =
            recoveredAt === null
              ? deps.templates.opened(input)
              : deps.templates.recovered({ ...input, recoveredAt });
          return linksToIncident(rendered, mail.incidentId, recoveredAt !== null) ? rendered : null;
        },
        headers: () => unsubscribeHeaders({ url: links.oneClick }),
      });
    } catch (e) {
      if (!(e instanceof MailRetry)) throw e;
      return failed('send_retrying', attempts, true, e.code);
    }
    if (outcome === 'sent' || outcome === 'done') {
      // The mail has gone: not knowing its id must not make it look unsent.
      const id = await deps.providerId(key).catch(() => null);
      return { status: 'sent', provider_message_id: id };
    }
    return failed(outcome === 'suppressed' ? 'address_suppressed' : `send_${outcome}`, 1, false);
  }

  async function sendSlack(url: string, text: string, attempts: number): Promise<TryOutcome> {
    const result = await deps.postSlack(url, text);
    if (result.ok) return { status: 'sent' };
    // With no answer from Slack the message may have been posted, so that one is not repeated.
    return failed(result.code, attempts, result.retryable && result.code !== 'network');
  }

  return {
    /** `source` is the `changes.source` of the change behind the incident: how it was seen. */
    async deliver(
      accountId: string,
      incidentId: string,
      source: string | null = null,
    ): Promise<Delivered> {
      if (!deps.enabled() || !(await deps.on(accountId))) return { skip: 'off' };
      if (!deps.pageReady) return { skip: 'no_incident_page' };
      const store = deps.store(accountId);
      const incident = await store.incident(incidentId);
      if (incident === null) return { skip: 'not_found' };
      if (LEVEL_DELIVERY[incident.level] !== 'at_once') return { skip: 'not_at_once' };
      const recoveredAt = incident.close_reason === 'recovered' ? incident.closed_at : null;
      if (incident.closed_at !== null && recoveredAt === null) return { skip: 'closed' };
      const what = whatOf(incident.cause_key);
      const parts = incident.five_part;
      if (what === null || parts === null) return { skip: 'nothing_to_say' };
      const siteId = incident.site_id;
      const site = await live(accountId, siteId);
      if ('skip' in site) return site;

      const done = { sent: 0, failed: 0, suppressed: 0, again: null as string | null };
      const callAgain = (at: string | null) => {
        if (at !== null && (done.again === null || Date.parse(at) < Date.parse(done.again))) {
          done.again = at;
        }
      };
      const stored = () => readDeliveries(deps.deliveries(accountId), { siteId, incidentId });
      const planOf = (d: Destination[]) =>
        planOpened({ step: 'open', incident }, accountId, d, iso());

      let plans: PlannedDelivery[];
      let resolved: Resolved[] = [];
      let full = false;
      let held: NotSent | undefined;
      // One destination that throws stops no other; the first error is the caller's once all were tried.
      const errors: unknown[] = [];
      /** Why a planned message is stored and not sent; undefined for one to send. */
      const notSent = (plan: PlannedDelivery): NotSent | undefined =>
        resolved.find((d) => sameDestination(d, plan))?.notSent ??
        (plan.channel === 'webhook' ? held : undefined);
      if (recoveredAt === null) {
        const { resolveDestinations } = deps.delivery;
        try {
          resolved = await resolveDestinations(accountId, siteId, incident.level);
        } catch (e) {
          // No row can name a webhook that was not read, so the caller hears of it and calls again.
          if (!(e instanceof WebhookUnread) || e.others.length === 0) throw e;
          errors.push(e);
          resolved = e.others;
        }
        if (resolved.length === 0) return done;
        resolved = asStored(resolved, await stored());
        plans = planOf(resolved.filter((d) => !d.ifUntold));
        held = await webhooksHeld(accountId, plans);
        // Only a message that would be sent takes one of the day's three places.
        const first = plans.find((plan) => notSent(plan) === undefined);
        if (first !== undefined) {
          const place = await deps.cap(accountId).take(first, incident.opened_at, iso());
          if (place === 'off') return { skip: 'off' };
          full = place === 'full';
        }
      } else {
        const told = await stored();
        plans = planRecovered(incident, accountId, told, iso());
        held = await webhooksHeld(accountId, plans);
        // An urgent message still on its way out has no `sent` row yet: ask again once it has settled.
        const leaving = (d: Delivery) =>
          d.message_kind === 'opened' &&
          d.status === 'pending' &&
          d.attempts > 0 &&
          deps.now() - Date.parse(d.updated_at) < UNDER_WAY_MS;
        if (told.some(leaving)) callAgain(iso(deps.now() + MINUTE));
        if (plans.length === 0) return done;
      }

      const { zone, everyone, client, webhookUnread } = await deps.reach(accountId, siteId);
      /** Why a destination the reach does not hold is not told: gone, or not read this time. */
      const unreachable = ({ channel }: PlannedDelivery): NotSent => {
        if (webhookUnread && channel === 'webhook') {
          // An opening is not stored as failed, which would keep the next call from sending it.
          if (recoveredAt === null) throw new WebhookUnread();
          return WEBHOOK_UNREADABLE;
        }
        if (!client?.unread.has(channel)) return RECIPIENT_GONE;
        // A webhook is tried again only after its receiver's own answer.
        if (channel === 'webhook') return ROUTE_UNREADABLE;
        const routesRead = !client.unread.has('email');
        return { ...(routesRead ? SLACK_UNREADABLE : ROUTE_UNREADABLE), retry: true };
      };
      const mail: Omit<IncidentMail, 'unsubscribeUrl'> = {
        host: site.host,
        siteId,
        incidentId,
        level: incident.level,
        condition: what.condition,
        what,
        openedAt: incident.opened_at,
        zone,
        parts,
        source,
      };
      const slackText = () =>
        slackIncidentText({
          host: site.host,
          parts,
          source,
          openedAt: incident.opened_at,
          recoveredAt,
          zone,
          links: incidentLinks(incidentId),
        });

      async function sendWebhook(
        { webhookId }: Extract<Reachable, { channel: 'webhook' }>,
        { id: deliveryId, attempts, ...row }: Delivery,
      ): Promise<TryOutcome> {
        const { account_id, site_id, channel, destination_hash, destination_label } = row;
        const to = { account_id, site_id, channel, destination_hash, destination_label };
        try {
          const result = await deps.delivery.sendWebhook(
            { ...to, deliveryId, webhookId },
            { incident: incident!, host: mail.host, seen: howSeen({ source }) },
          );
          return result.ok
            ? { status: 'sent', http_status: result.httpStatus }
            : failed(result.reason, attempts, result.retry, result.errorCode);
        } catch {
          // The error is dropped: its text could name the address. The message may have gone out.
          return failed('webhook_failed', attempts, false);
        }
      }

      function tryOnce(plan: PlannedDelivery, to: Reachable, row: Delivery): Promise<TryOutcome> {
        if (to.channel === 'email') return sendEmail(to, plan, mail, recoveredAt, row.attempts);
        if (to.channel === 'slack') return sendSlack(to.url, slackText(), row.attempts);
        return sendWebhook(to, row);
      }

      /** Makes one planned delivery, or stores why it is not made; a skip ends the rest too. */
      async function make(plan: PlannedDelivery, because = notSent(plan)): Promise<Skip | null> {
        const to = everyone.find((r) => sameDestination(r, plan)) ?? null;
        const why =
          because ??
          (full
            ? DAILY_CAP
            : to === null
              ? unreachable(plan)
              : to.channel === 'webhook' && !to.usable
                ? WEBHOOK_OFF
                : to.channel === 'webhook' &&
                    plan.message_kind === 'recovered' &&
                    to.includeRecovery === false
                  ? RECOVERY_OFF
                  : undefined);
        if (why?.status === 'suppressed') {
          const { reason } = why;
          const { step } = await store.addDelivery(plan, { status: 'suppressed', reason }, iso());
          if (step === 'changed') done.suppressed += 1;
          return step === 'off' || step === 'not_found' ? { skip: step } : null;
        }
        const row = await store.addDelivery(plan, { status: 'pending' }, iso());
        if (row.step === 'off' || row.step === 'not_found') return { skip: row.step };
        const { status } = row.delivery;
        if (status === 'sent' || status === 'suppressed') return null;

        const still = await live(accountId, siteId);
        if ('skip' in still) return still;
        if (recoveredAt === null && (await store.incident(incidentId))?.closed_at !== null) {
          return { skip: 'closed' };
        }
        const claim = await store.claim(plan.idempotency_key, iso());
        if (claim.step === 'off' || claim.step === 'not_found') return { skip: claim.step };
        if (claim.step === 'unchanged') {
          callAgain(claim.delivery.next_retry_at);
          return null;
        }
        if (!(await deps.on(accountId))) return { skip: 'off' };

        const { attempts } = claim.delivery;
        const outcome = why
          ? failed(why.reason, attempts, why.retry === true)
          : await tryOnce(plan, to!, claim.delivery);
        const settled = await store.settle(claim.delivery, outcome, iso());
        done[outcome.status] += 1;
        if (settled.step === 'changed') callAgain(settled.delivery.next_retry_at);
        return null;
      }

      for (const plan of plans) {
        try {
          const stop = await make(plan);
          if (stop !== null) return stop;
        } catch (e) {
          errors.push(e);
        }
      }
      const itself = resolved.find((d) => d.ifUntold);
      if (itself && !clientTold(await stored(), resolved, everyone)) {
        const stop = await make(planOf([itself])[0]!, itself.notSent);
        if (stop !== null) return stop;
      }
      if (errors.length > 0) throw errors[0];
      return done;
    },
  };
}

const check = (what: string, error: { code?: string } | null): void => {
  if (error) throw new Error(`incident delivery: ${what}: ${error.code ?? 'error'}`);
};

/** The id of a site's nth urgent incident of a UTC day, for the first delivery row it stores. */
const placeId = (siteId: string, openedAt: string, n: number): string =>
  stableId('incident_daily_cap', siteId, utcDay(openedAt), String(n));

const UNIQUE_VIOLATION = '23505';

/**
 * The cap over `public.incident_deliveries`. Places are tried in order and never given back, so two
 * runs of one incident meet at the same place. An insert the table refuses is either a place that is
 * taken, by this incident or another, or a message that already has its row.
 */
export function dailyCap(gate: IncidentGate, sb: SupabaseClient, accountId: string): DailyCap {
  return {
    async take(first, openedAt, at) {
      const row = deliveryRow(first, { status: 'pending' }, at);
      for (let n = 1; n <= URGENT_PER_DAY; n++) {
        const id = placeId(first.site_id, openedAt, n);
        if (!(await incidentsOn(gate, sb, accountId))) return 'off';
        const { error } = await sb.from('incident_deliveries').insert({ ...row, id });
        if (error === null) return 'told';
        if (error.code !== UNIQUE_VIOLATION) check('taking a place of the day', error);
        const { data, error: unread } = await sb
          .from('incident_deliveries')
          .select('incident_id')
          .eq('id', id)
          .eq('account_id', accountId)
          .maybeSingle();
        check('reading a place of the day', unread);
        if (data?.incident_id === first.incident_id) return 'told';
      }
      return 'full';
    },
  };
}

/** The site's own rule of a kind, else the account's, as the alerts read them (alert-rules.ts). */
function channelsSet(rules: readonly AlertRuleInput[], siteId: string): Set<DeliveryChannel> {
  const own = new Set(rules.filter((r) => r.site_id === siteId).map((r) => r.kind));
  const applies = (r: AlertRuleInput) =>
    r.site_id === siteId || (r.site_id === null && !own.has(r.kind));
  return new Set(rules.filter((r) => applies(r) && r.enabled).flatMap((r) => r.channels));
}

/**
 * Who can be told about a site, from what the account already set: the seats that take alert email for
 * it (`alert_email_recipients`), the account's Slack webhook, and the channels its alert rules name; for
 * a Pro account, its own webhook (`accountWebhook`); and for an Agency account, that and what its
 * client's alert routes add (`clientReach`).
 */
export function siteReach(
  sb: SupabaseClient,
  { pepper, mails, now }: { pepper: string | null; mails: boolean; now: () => number },
) {
  const alerts = supabaseAlertStore(sb);
  return async (accountId: string, siteId: string): Promise<SiteReach> => {
    const channels = new Set<DeliveryChannel>();
    const nobody = { zone: 'UTC', everyone: [], channels, client: null, webhookUnread: false };
    if (pepper === null) return nobody;
    const site = await sb
      .from('sites')
      .select('slack_channel, client_name')
      .eq('id', siteId)
      .eq('account_id', accountId)
      .is('removed_at', null)
      .maybeSingle();
    check('reading a site', site.error);
    const account = await sb
      .from('accounts')
      .select(`timezone, ${ACCOUNT_CLOCK_COLUMNS}`)
      .eq('id', accountId)
      .maybeSingle();
    check('reading an account', account.error);
    if (site.data === null || account.data === null) return nobody;
    const owner = account.data as unknown as Record<string, unknown>;

    await alerts.seedDefaultRules(accountId);
    const rules = await pagedRows<AlertRuleInput>('alert_rules', (from, to) =>
      sb
        .from('alert_rules')
        .select('id, site_id, kind, enabled, threshold_points, channels')
        .eq('account_id', accountId)
        .order('id')
        .range(from, to),
    );
    const everyone: Reachable[] = [];
    for (const r of mails ? await alerts.emailRecipients(accountId, siteId) : []) {
      everyone.push({
        channel: 'email',
        destination_hash: emailDestinationHash(pepper, [r.email]),
        destination_label: emailLabel(r.email),
        ...r,
      });
    }
    const url = await alerts.slackUrl(accountId, new Date(now()));
    const accountSlack = url !== null && checkWebhookUrl(url).ok && isSlackWebhook(url);
    if (accountSlack) {
      everyone.push({
        channel: 'slack',
        destination_hash: slackDestinationHash(pepper, url),
        destination_label: slackLabel(site.data.slack_channel as string | null),
        routeId: null,
        url,
      });
    }
    let client: ClientReach | null = null;
    let webhookUnread = false;
    const tier = effectiveTier(clockFromAccountRow(owner), new Date(now()));
    if (tier === 'pro') {
      try {
        everyone.push(...(await accountWebhook(sb, { id: siteId, accountId }, pepper)));
      } catch {
        // Email and Slack are told without it.
        webhookUnread = true;
      }
    } else if (tier === 'agency') {
      const clientName = site.data.client_name as string | null;
      const about = { id: siteId, accountId, clientName };
      const theirs = await clientReach(sb, about, { pepper, accountSlack, mails });
      client = theirs.client;
      everyone.push(...theirs.reachable);
    }
    return {
      zone: zoneOrUtc(owner.timezone as string | null),
      everyone,
      channels: channelsSet(rules, siteId),
      client,
      webhookUnread,
    };
  };
}

/**
 * The default `resolveDestinations`: everyone of the account's who can be told, on a channel set for
 * the site, and for an Agency account what the client's route adds and which channel it names. The
 * account's own webhook needs no rule to name it: one that is on, naming any channel, is enough. When
 * a Pro account's webhook would be told and could not be read, it throws `WebhookUnread`.
 */
export const destinationsOf =
  (reach: IncidentDeliveryDeps['reach']): DeliveryPorts['resolveDestinations'] =>
  async (accountId, siteId, level = 'urgent') => {
    const { everyone, channels, client, webhookUnread } = await reach(accountId, siteId);
    if (client !== null) {
      const { site, routes, accountDefault } = client;
      const chosen = chooseRoute(site, routes, accountDefault);
      const route = routeOf(client, chosen);
      const used =
        route !== null && !takes(route, channels, level)
          ? chooseRoute(site, [], accountDefault)
          : chosen;
      return routedDestinations({ everyone, channels }, client, used);
    }
    const told = everyone
      .filter((r) => (r.channel === 'webhook' ? channels.size > 0 : channels.has(r.channel)))
      .map(({ channel, destination_hash, destination_label }) => ({
        channel,
        destination_hash,
        destination_label,
      }));
    if (webhookUnread && channels.size > 0) throw new WebhookUnread(told);
    return told;
  };

/**
 * What the delivery runs on in production, over the service-role client and look-wiring.ts's
 * `engineOn` that a caller gives.
 */
export function incidentDeliveryDeps(
  env: Env,
  sb: SupabaseClient,
  engineOn: IncidentGate['engineOn'],
): IncidentDeliveryDeps {
  const gate = { env, engineOn };
  const mail: MailDeps = {
    ledger: supabaseMailLedger(sb),
    transport: resendTransport(env.RESEND_API_KEY),
    pepper: mailPepper(env),
    now: () => new Date(),
    // Ids and codes, never an address or a URL.
    log: (event, fields) => console.warn(JSON.stringify({ event, ...fields })),
  };
  const secret = linkSecret(env);
  const reach = siteReach(sb, {
    pepper: mail.pepper,
    mails: mail.transport !== null && secret !== null,
    now: Date.now,
  });
  return {
    enabled: () => incidentSwitches(env) !== 'off',
    on: (accountId) => incidentsOn(gate, sb, accountId),
    now: Date.now,
    pageReady: INCIDENT_PAGE_READY,
    sites: supabaseSentinelStore(sb),
    store: (accountId) => incidentStore(gate, sb, accountId),
    deliveries: (accountId) => supabaseDeliveryRows(gate, sb, accountId),
    cap: (accountId) => dailyCap(gate, sb, accountId),
    reach,
    delivery: {
      resolveDestinations: destinationsOf(reach),
      ...incidentWebhook({
        on: webhooksOnFor(gate, sb),
        sb,
        pepper: mail.pepper,
        post: webhookPoster(),
        now: () => new Date(),
      }),
    },
    mail,
    linkSecret: secret,
    unsubscribeLinks: (key, seatId, now) => unsubscribeLinks(key, seatId, 'alerts', now),
    providerId: (key) => supabaseAlertStore(sb).emailProviderId(key),
    templates: { opened: incidentAlertTemplate, recovered: incidentRecoveryTemplate },
    postSlack: slackPoster(),
  };
}
