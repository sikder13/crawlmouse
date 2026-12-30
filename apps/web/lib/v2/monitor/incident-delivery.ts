/**
 * Sends what an incident has to say (issue #697): the urgent message when it opens and the recovery
 * message when it ends. Exported and registered nowhere: no Inngest function or route calls it.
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
import { maskEmail } from '../../auth/mask-email';
import { effectiveTier } from '../../entitlement-v2';
import { mailPepper } from '../mail/address-hash';
import { unsubscribeHeaders } from '../mail/headers';
import { supabaseMailLedger } from '../mail/ledger';
import { mailUrl, unsubscribeLinks, type UnsubscribeLinks } from '../mail/links';
import { MailRetry, send, type MailDeps } from '../mail/send';
import { incidentAlertTemplate } from '../mail/templates/incident-alert';
import { incidentRecoveryTemplate } from '../mail/templates/incident-recovery';
import { resendTransport } from '../mail/transport';
import type { RenderedMail } from '../mail/types';
import { linkSecret } from '../mail/unsubscribe-token';
import { clockFromAccountRow } from '../pipeline/account-clock';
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
  deliveryRow,
  LEVEL_DELIVERY,
  planOpened,
  planRecovered,
  type Destination,
  type PlannedDelivery,
} from './delivery-rules';
import { howSeen, type FiveParts } from './five-parts';
import { readCauseKey } from './incident-engine';
import { NO_DELIVERY, type DeliveryPorts } from './incident-functions';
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
import { checkWebhookUrl } from './webhook-url';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Whether `/alerts/<id>` answers its `confirm` links (deliverable 6). It does not yet, and each message
 * links there, so nothing is sent. The part that ships that page sets this to true.
 */
export const INCIDENT_PAGE_READY: boolean = false;

/** Urgent incidents told per site and UTC day. */
export const URGENT_PER_DAY = 3;

/** Minutes until a failed try is due again, by how many were made. */
const RETRY_MINUTES = [3, 10, 30, 60];
const MINUTE = 60_000;
/** A try still without an answer after this long is taken for one whose process died. */
const UNDER_WAY_MS = 10 * MINUTE;

/** A destination that can be sent to now, with the address its row does not hold. */
export type Reachable = Destination &
  ({ channel: 'email'; seatId: string; email: string } | { channel: 'slack'; url: string });

export interface SiteReach {
  /** The account's zone, for the times a message says. */
  zone: string;
  /** Everyone who can be told about the site, whether or not their channel is set for it. */
  everyone: Reachable[];
  /** The channels its enabled alert rules name. */
  channels: ReadonlySet<DeliveryChannel>;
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
  /** `resolveDestinations` says who is told; `sendWebhook` is called only when one is connected. */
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

const same = (a: Destination, b: Destination) =>
  a.channel === b.channel && a.destination_hash === b.destination_hash;

/** A code as a delivery row may hold it. */
const token = (code: string): string | null => (/^[a-z0-9_]{1,40}$/.test(code) ? code : null);

export function incidentDelivery(deps: IncidentDeliveryDeps) {
  const iso = (ms = deps.now()) => new Date(ms).toISOString();
  const webhooks = deps.delivery.sendWebhook !== NO_DELIVERY.sendWebhook;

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
    const links = deps.unsubscribeLinks(deps.linkSecret!, to.seatId, new Date(deps.now()));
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
    /**
     * The messages say how the incident was seen from its own `seen_source`. `olderSource` is used only
     * for an incident that stored none.
     */
    async deliver(
      accountId: string,
      incidentId: string,
      olderSource: string | null = null,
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
      const source = incident.seen_source ?? olderSource;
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
      const canSend = (d: Destination) => d.channel !== 'webhook' || webhooks;

      let plans: PlannedDelivery[];
      if (recoveredAt === null) {
        const to = await deps.delivery.resolveDestinations(accountId, siteId);
        plans = planOpened({ step: 'open', incident }, accountId, to.filter(canSend), iso());
        if (plans.length === 0) return done;
        const place = await deps.cap(accountId).take(plans[0]!, incident.opened_at, iso());
        if (place === 'off') return { skip: 'off' };
        if (place === 'full') {
          for (const plan of plans) {
            const { step } = await store.addDelivery(
              plan,
              { status: 'suppressed', reason: 'daily_cap' },
              iso(),
            );
            if (step === 'off' || step === 'not_found') return { skip: step };
            if (step === 'changed') done.suppressed += 1;
          }
          return done;
        }
      } else {
        const told = await readDeliveries(deps.deliveries(accountId), { siteId, incidentId });
        plans = planRecovered(incident, accountId, told, iso()).filter(canSend);
        // An urgent message still on its way out has no `sent` row yet: ask again once it has settled.
        const leaving = (d: Delivery) =>
          d.message_kind === 'opened' &&
          d.status === 'pending' &&
          d.attempts > 0 &&
          deps.now() - Date.parse(d.updated_at) < UNDER_WAY_MS;
        if (told.some(leaving)) callAgain(iso(deps.now() + MINUTE));
        if (plans.length === 0) return done;
      }

      const { zone, everyone } = await deps.reach(accountId, siteId);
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

      async function tryOnce(plan: PlannedDelivery, to: Reachable | null, attempts: number) {
        if (to === null) {
          try {
            await deps.delivery.sendWebhook(plan, {
              incident: incident!,
              seen: howSeen({ source }),
            });
            return { status: 'sent' } as const;
          } catch {
            return failed('webhook_failed', attempts, false);
          }
        }
        return to.channel === 'email'
          ? sendEmail(to, plan, mail, recoveredAt, attempts)
          : sendSlack(to.url, slackText(), attempts);
      }

      /** Makes one planned delivery; a skip ends the rest too. */
      async function make(plan: PlannedDelivery): Promise<Skip | null> {
        const to = everyone.find((r) => same(r, plan)) ?? null;
        if (to === null && plan.channel !== 'webhook') {
          // Told before, and since unsubscribed, taken off the account, or moved to another channel.
          const gone = { status: 'suppressed', reason: 'recipient_gone' } as const;
          const { step } = await store.addDelivery(plan, gone, iso());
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

        const outcome = await tryOnce(plan, to, claim.delivery.attempts);
        const settled = await store.settle(claim.delivery, outcome, iso());
        done[outcome.status] += 1;
        if (settled.step === 'changed') callAgain(settled.delivery.next_retry_at);
        return null;
      }

      // One destination that throws stops no other; the first error is the caller's once all were tried.
      const errors: unknown[] = [];
      for (const plan of plans) {
        try {
          const stop = await make(plan);
          if (stop !== null) return stop;
        } catch (e) {
          errors.push(e);
        }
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

const SLACK_CHANNEL = /^#[a-z0-9_-]{1,80}$/;

/** An address as a row may show it: `o…@example.com`, and `…@example.com` for one of one character. */
function emailLabel(address: string): string | null {
  const masked = maskEmail(address)?.replace(/^[^…]@/, '…@') ?? null;
  return masked !== null && masked.length <= 120 ? masked : null;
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
 * it (`alert_email_recipients`), the account's Slack webhook, and the channels its alert rules name.
 */
export function siteReach(
  sb: SupabaseClient,
  { pepper, mails, now }: { pepper: string | null; mails: boolean; now: () => number },
) {
  const alerts = supabaseAlertStore(sb);
  return async (accountId: string, siteId: string): Promise<SiteReach> => {
    const nobody = { zone: 'UTC', everyone: [], channels: new Set<DeliveryChannel>() };
    if (pepper === null) return nobody;
    const site = await sb
      .from('sites')
      .select('slack_channel')
      .eq('id', siteId)
      .eq('account_id', accountId)
      .is('removed_at', null)
      .maybeSingle();
    check('reading a site', site.error);
    const account = await sb.from('accounts').select('timezone').eq('id', accountId).maybeSingle();
    check('reading an account', account.error);
    if (site.data === null || account.data === null) return nobody;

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
    if (url !== null && checkWebhookUrl(url).ok && isSlackWebhook(url)) {
      const channel = site.data.slack_channel as string | null;
      everyone.push({
        channel: 'slack',
        destination_hash: slackDestinationHash(pepper, url),
        destination_label: channel !== null && SLACK_CHANNEL.test(channel) ? channel : 'Slack',
        url,
      });
    }
    return {
      zone: zoneOrUtc(account.data.timezone as string | null),
      everyone,
      channels: channelsSet(rules, siteId),
    };
  };
}

/** The default `resolveDestinations`: everyone who can be told, on a channel set for the site. */
export const destinationsOf =
  (reach: IncidentDeliveryDeps['reach']): DeliveryPorts['resolveDestinations'] =>
  async (accountId, siteId) => {
    const { everyone, channels } = await reach(accountId, siteId);
    return everyone
      .filter((r) => channels.has(r.channel))
      .map(({ channel, destination_hash, destination_label }) => ({
        channel,
        destination_hash,
        destination_label,
      }));
  };

/**
 * What the delivery runs on in production, over the service-role client and look-wiring.ts's
 * `engineOn` that a caller gives. No webhook sender is connected.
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
      sendWebhook: NO_DELIVERY.sendWebhook,
    },
    mail,
    linkSecret: secret,
    unsubscribeLinks: (key, seatId, now) => unsubscribeLinks(key, seatId, 'alerts', now),
    providerId: (key) => supabaseAlertStore(sb).emailProviderId(key),
    templates: { opened: incidentAlertTemplate, recovered: incidentRecoveryTemplate },
    postSlack: slackPoster(),
  };
}
