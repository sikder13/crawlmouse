/**
 * The weekly incident digest's work (issue #698), which inngest/incidents.ts runs each hour, and for
 * each account that is due.
 *
 * - `digestsDue(now)`: one `incident.digest.requested` per account whose Friday 09:00, on its own clock,
 *   fell in the hour up to `now`.
 * - `sendDigest(due)`: one email per recipient, holding what was worth knowing on the account's sites
 *   from the Friday 09:00 before to this one. A week with nothing worth knowing sends nothing.
 *
 * One email covers several sites, and a delivery row names one. So each email has a row for each site
 * it lists, and the rows are stored before it is sent and settled together with its one answer: the
 * same status, time and provider id. A site's log then says who was told about that site.
 *
 * The mail ledger (mail/send.ts) decides whether the email goes, under one key per account, week and
 * address. A row left `pending` by a try that never reported is therefore settled by asking the ledger
 * again, which repeats no email it holds as sent.
 *
 * Recipients are the site's configured email destinations (`alert_email_recipients`: the seats that may
 * read the site and take alerts by email), less those with the weekly email off (`summary_recipients`).
 * The unsubscribe link turns the weekly email off and leaves urgent alerts on. `resolveDestinations` is
 * not used: it answers a hash and a label, and an email needs the address and the seat.
 *
 * The switches, the plan and the account are read on entry, and again once the ledger says to send.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { maskEmail } from '../../auth/mask-email';
import { effectiveTier, type EntitlementClock } from '../../entitlement-v2';
import { inngest } from '../../inngest';
import { daysBefore } from '../format';
import { hashMailAddress } from '../mail/address-hash';
import { unsubscribeHeaders } from '../mail/headers';
import { mailUrl, unsubscribeLinks, type UnsubscribeLinks } from '../mail/links';
import { MailRetry, send, type MailDeps, type SendOutcome } from '../mail/send';
import {
  weeklyDigestTemplate,
  type DigestItem,
  type DigestSite,
} from '../mail/templates/weekly-digest';
import type { RenderedMail } from '../mail/types';
import { linkSecret } from '../mail/unsubscribe-token';
import { ACCOUNT_CLOCK_COLUMNS, clockFromAccountRow } from '../pipeline/account-clock';
import type { Delivery } from '../record/read-deliveries';
import { incidentSwitches } from '../sprint-flags';
import { sendEach, type AlertStore, type SeatOutcome } from './alerts';
import { supabaseAlertStore, zoneOrUtc } from './alerts-store';
import { LEVEL_DELIVERY, nextDigestAt, planDigest, type Destination } from './delivery-rules';
import { INCIDENT_PAGE_READY } from './incident-delivery';
import type { LookWiring } from './incident-functions';
import {
  incidentsOn,
  incidentStore,
  MAX_PAGE,
  type IncidentCursor,
  type IncidentStore,
  type TryOutcome,
} from './incidents-store';
import { inLists } from './paged';
import type { SummaryStore } from './summary';
import { supabaseSummaryStore } from './summary-store';

type Env = Readonly<Record<string, string | undefined>>;
type Row = Record<string, unknown>;

export interface DigestDue {
  accountId: string;
  /** That Friday 09:00, as an instant: where the week it covers ends. */
  dueAt: string;
  /** That Friday's date on the account's clock. It names the week in every key. */
  week: string;
}

export interface DigestRequested {
  id: string;
  name: 'incident.digest.requested';
  data: DigestDue;
}

/** An account neither deleted nor marked for deletion. */
export interface DigestAccount {
  id: string;
  zone: string;
  clock: EntitlementClock;
}

export interface DigestRows {
  /** Accounts in id order, after the account `after`; none past the last. */
  accounts(after: string | null): Promise<DigestAccount[]>;
  account(accountId: string): Promise<DigestAccount | null>;
  /** The host of each of these sites that is the account's and not removed. */
  hosts(accountId: string, siteIds: readonly string[]): Promise<Map<string, string>>;
}

export type DigestLogEvent = 'digest.unconfigured' | 'digest.no_link_secret' | 'digest.no_parts';

export interface DigestDeps {
  /** Whether both switches are on for anyone, asked before anything is read. */
  enabled(): boolean;
  /** Whether both switches are on for an account. */
  on(accountId: string): Promise<boolean>;
  now(): Date;
  rows: DigestRows;
  store(accountId: string): Pick<IncidentStore, 'incidents' | 'addDelivery' | 'claim' | 'settle'>;
  alerts: Pick<AlertStore, 'emailRecipients' | 'emailProviderId'>;
  weekly: Pick<SummaryStore, 'recipients'>;
  mail: MailDeps;
  /** EMAIL_LINK_SECRET, or null when unset: no digest goes without its unsubscribe link. */
  linkSecret: string | null;
  unsubscribeLinks(secret: string, seatId: string, now: Date): UnsubscribeLinks;
  send(event: DigestRequested): Promise<unknown>;
  log(event: DigestLogEvent, fields: Readonly<Record<string, string | number>>): void;
  /** Whether the incident page can show an incident (`INCIDENT_PAGE_READY`, when absent). */
  pageReady?: boolean;
}

type Skip = {
  skip:
    | 'off'
    | 'no_account'
    | 'free'
    | 'unconfigured'
    | 'no_link_secret'
    | 'empty'
    | 'no_recipients';
};
export type DigestAnswer = Skip | { sent: number; outcomes: SeatOutcome[] };

interface Recipient {
  seatId: string;
  email: string;
  sites: DigestSite[];
}

const HOUR_MS = 60 * 60 * 1000;
const DAYS = 7;

/** After these the ledger may hold the email as sent, so the rows wait for its answer. */
const UNREPORTED: ReadonlySet<string> = new Set(['busy', 'claim_failed', 'finish_failed']);

const LABEL_MAX = 120;

/** The masked address, or null when masking leaves it whole or it does not fit. */
function labelOf(email: string): string | null {
  const label = maskEmail(email);
  return label?.includes('…') && label.length <= LABEL_MAX ? label : null;
}

/** Whether a mail links to an incident's page. The digest links to sites and changes, and to none. */
const linksToIncidents = (mail: RenderedMail): boolean =>
  [mail.html, mail.text].some((body) => body.includes(mailUrl('/alerts/')));

/** The date an instant falls on in the zone, as YYYY-MM-DD. */
const dateIn = (at: string, timeZone: string): string =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(at));

export function digestWork(deps: DigestDeps, render = weeklyDigestTemplate) {
  const { pageReady = INCIDENT_PAGE_READY } = deps;
  const paid = (a: DigestAccount) => effectiveTier(a.clock, deps.now()) !== 'free';

  /** The account while it may be sent a digest, else why not. */
  async function ready(accountId: string): Promise<{ account: DigestAccount } | Skip> {
    if (!deps.enabled()) return { skip: 'off' };
    const account = await deps.rows.account(accountId);
    if (account === null) return { skip: 'no_account' };
    if (!paid(account)) return { skip: 'free' };
    return (await deps.on(accountId)) ? { account } : { skip: 'off' };
  }

  /** What was worth knowing from `since` to `until`, by site. */
  async function weekOf(
    accountId: string,
    since: string,
    until: string,
  ): Promise<Map<string, DigestItem[]>> {
    const store = deps.store(accountId);
    const from = Date.parse(since);
    const to = Date.parse(until);
    const bySite = new Map<string, DigestItem[]>();
    let withoutParts = 0;
    let after: IncidentCursor | null = null;
    do {
      const page: Awaited<ReturnType<IncidentStore['incidents']>> = await store.incidents({
        limit: MAX_PAGE,
        ...(after ? { after } : {}),
      });
      for (const { level, site_id, opened_at, five_part } of page.incidents) {
        const at = Date.parse(opened_at);
        if (LEVEL_DELIVERY[level] !== 'weekly_digest' || at < from || at >= to) continue;
        if (five_part === null) {
          withoutParts += 1;
          continue;
        }
        // An incident does not say how it was seen, so the mail leaves that line out.
        const item = { seenAt: opened_at, parts: five_part, source: null };
        bySite.set(site_id, [...(bySite.get(site_id) ?? []), item]);
      }
      // Newest first: past the start of the week there is nothing more to find.
      after = page.next !== null && Date.parse(page.next.opened_at) >= from ? page.next : null;
    } while (after !== null);
    if (withoutParts > 0) {
      deps.log('digest.no_parts', { account: accountId, incidents: withoutParts });
    }
    return bySite;
  }

  /** Who is told, each with the sites they are told about. */
  async function recipientsOf(
    accountId: string,
    sites: readonly DigestSite[],
  ): Promise<Recipient[]> {
    const weekly = new Set((await deps.weekly.recipients(accountId)).map((r) => r.seatId));
    const bySeat = new Map<string, Recipient>();
    for (const site of sites) {
      for (const { seatId, email } of await deps.alerts.emailRecipients(accountId, site.siteId)) {
        if (!weekly.has(seatId)) continue;
        const had = bySeat.get(seatId) ?? { seatId, email, sites: [] };
        had.sites.push(site);
        bySeat.set(seatId, had);
      }
    }
    return [...bySeat.values()];
  }

  /** One recipient's email and its rows. */
  async function deliver(
    r: Recipient,
    { accountId, week, dueAt }: DigestDue,
    {
      since,
      zone,
      pepper,
      secret,
    }: { since: string; zone: string; pepper: string; secret: string },
  ): Promise<SendOutcome> {
    const store = deps.store(accountId);
    const now = deps.now();
    const at = now.toISOString();
    const hash = hashMailAddress(pepper, r.email);
    const to: Destination = {
      channel: 'email',
      destination_hash: hash,
      destination_label: labelOf(r.email),
    };

    const rows: { site: DigestSite; delivery: Delivery; fresh: boolean }[] = [];
    for (const site of r.sites) {
      const [plan] = planDigest(
        ['worth_knowing'],
        { siteId: site.siteId, accountId },
        [to],
        since,
        zone,
      );
      // The week by its Friday's date and not its instant: a time zone changed on the day is one week.
      const idempotency_key = `digest:${accountId}:${site.siteId}:${week}:email:${hash}`;
      const row = await store.addDelivery({ ...plan!, idempotency_key }, { status: 'pending' }, at);
      if (row.step === 'off') return 'nothing_to_send';
      // Removed since the week was read.
      if (row.step === 'not_found') continue;
      rows.push({ site, delivery: row.delivery, fresh: row.step === 'changed' });
    }
    if (rows.length === 0) return 'nothing_to_send';
    if (rows.every((row) => row.delivery.status === 'sent')) return 'done';

    const listed: DigestSite[] = [];
    const tries: { delivery: Delivery; fresh: boolean }[] = [];
    for (const { site, delivery, fresh } of rows) {
      const claim = await store.claim(delivery.idempotency_key, at);
      if (claim.step === 'off') return 'nothing_to_send';
      if (claim.step === 'not_found') continue;
      listed.push(site);
      if (claim.step === 'changed' || claim.delivery.status === 'pending') {
        tries.push({ delivery: claim.delivery, fresh });
      }
    }
    if (tries.length === 0) return 'failed';
    const settle = async (outcome: (fresh: boolean) => TryOutcome) => {
      const when = deps.now().toISOString();
      for (const t of tries) await store.settle(t.delivery, outcome(t.fresh), when);
    };

    const key = `incident-digest:${accountId}:${week}:${hash}`;
    const links = deps.unsubscribeLinks(secret, r.seatId, now);
    let outcome: SendOutcome;
    try {
      outcome = await send(deps.mail, {
        // The ledger's list of kinds has none for this digest; this is the other weekly email's.
        kind: 'weekly_summary',
        to: r.email,
        idempotencyKey: key,
        accountId,
        render: async () => {
          if ('skip' in (await ready(accountId))) return null;
          const mail = render({
            since,
            until: dueAt,
            zone,
            sites: listed,
            unsubscribeUrl: links.page,
          });
          // Held to what the incident mails are: no link to an incident the page cannot show.
          return !pageReady && linksToIncidents(mail) ? null : mail;
        },
        headers: () => unsubscribeHeaders({ url: links.oneClick }),
      });
    } catch (e) {
      if (e instanceof MailRetry && !UNREPORTED.has(e.code)) {
        await settle(() => ({
          status: 'failed',
          reason: 'send_retrying',
          error_code: e.code,
          next_retry_at: at,
        }));
      }
      throw e;
    }

    if (outcome === 'sent' || outcome === 'done') {
      const provider_message_id = await deps.alerts.emailProviderId(key);
      await settle((fresh) =>
        // The email went in an earlier run, and this site had no row then: it is not in that email.
        outcome === 'done' && fresh
          ? { status: 'failed', reason: 'not_in_digest' }
          : { status: 'sent', provider_message_id },
      );
    } else {
      const reason = outcome === 'suppressed' ? 'address_suppressed' : `send_${outcome}`;
      await settle(() => ({ status: 'failed', reason }));
    }
    return outcome;
  }

  return {
    /** `now` is fixed by the caller, so a repeated run finds the same accounts due. */
    async digestsDue(now: string): Promise<Skip | { requested: number }> {
      if (!deps.enabled()) return { skip: 'off' };
      const hourBefore = new Date(Date.parse(now) - HOUR_MS).toISOString();
      let requested = 0;
      let after: string | null = null;
      for (;;) {
        const page = await deps.rows.accounts(after);
        if (page.length === 0) return { requested };
        for (const account of page) {
          const dueAt = nextDigestAt(hourBefore, account.zone);
          if (Date.parse(dueAt) > Date.parse(now)) continue;
          if (!paid(account) || !(await deps.on(account.id))) continue;
          const week = dateIn(dueAt, account.zone);
          await deps.send({
            id: `incident-digest:${account.id}:${week}`,
            name: 'incident.digest.requested',
            data: { accountId: account.id, dueAt, week },
          });
          requested += 1;
        }
        after = page.at(-1)!.id;
      }
    },

    /**
     * Throws when a recipient's send is worth retrying, after each of the others had theirs. A run
     * after that one sends only what was not sent.
     */
    async sendDigest(due: DigestDue): Promise<DigestAnswer> {
      const { accountId, dueAt } = due;
      const may = await ready(accountId);
      if ('skip' in may) return may;
      const { pepper, transport } = deps.mail;
      if (pepper === null || transport === null) {
        deps.log('digest.unconfigured', { account: accountId });
        return { skip: 'unconfigured' };
      }
      const secret = deps.linkSecret;
      if (secret === null) {
        deps.log('digest.no_link_secret', { account: accountId });
        return { skip: 'no_link_secret' };
      }

      const { zone } = may.account;
      const since = daysBefore(dueAt, DAYS, zone);
      const items = await weekOf(accountId, since, dueAt);
      const hosts = await deps.rows.hosts(accountId, [...items.keys()]);
      const sites = [...hosts].map(([siteId, host]) => ({
        siteId,
        host,
        items: items.get(siteId)!,
      }));
      if (sites.length === 0) return { skip: 'empty' };
      const recipients = await recipientsOf(accountId, sites);
      if (recipients.length === 0) return { skip: 'no_recipients' };

      const { outcomes, retry } = await sendEach(recipients, (r) =>
        deliver(r, due, { since, zone, pepper, secret }),
      );
      if (retry !== null) throw retry;
      return { sent: outcomes.filter((o) => o === 'sent').length, outcomes };
    },
  };
}

const check = (what: string, error: { code?: string } | null): void => {
  if (error) throw new Error(`incident digest: ${what}: ${error.code ?? 'error'}`);
};

/** Accounts one read of the hourly pass asks for. */
const ACCOUNTS_PAGE = 500;

export function supabaseDigestRows(sb: SupabaseClient): DigestRows {
  const live = () =>
    sb
      .from('accounts')
      .select(`id, timezone, ${ACCOUNT_CLOCK_COLUMNS}`)
      .is('deleted_at', null)
      .is('deletion_confirmed_at', null);
  const account = (row: Row): DigestAccount => ({
    id: row.id as string,
    zone: zoneOrUtc(row.timezone as string | null),
    clock: clockFromAccountRow(row),
  });
  return {
    async accounts(after) {
      const from = after === null ? live() : live().gt('id', after);
      const { data, error } = await from.order('id').limit(ACCOUNTS_PAGE);
      check('reading accounts', error);
      return ((data ?? []) as unknown as Row[]).map(account);
    },

    async account(accountId) {
      const { data, error } = await live().eq('id', accountId).maybeSingle();
      check('reading an account', error);
      return data === null ? null : account(data as unknown as Row);
    },

    async hosts(accountId, siteIds) {
      const hosts = new Map<string, string>();
      for (const ids of inLists(siteIds)) {
        const { data, error } = await sb
          .from('sites')
          .select('id, host')
          .eq('account_id', accountId)
          .is('removed_at', null)
          .in('id', ids);
        check('reading sites', error);
        for (const s of (data ?? []) as { id: string; host: string }[]) hosts.set(s.id, s.host);
      }
      return hosts;
    },
  };
}

/**
 * What the work runs on in production, over the service-role client a caller gives. The caller gives
 * `engineOn` for the reason `LookWiring` states, and the mailer, so that no transport is built here.
 */
export function digestDeps(
  env: Env,
  sb: SupabaseClient,
  { engineOn }: Pick<LookWiring, 'engineOn'>,
  mail: MailDeps,
): DigestDeps {
  const gate = { env, engineOn };
  return {
    enabled: () => incidentSwitches(env) !== 'off',
    on: (accountId) => incidentsOn(gate, sb, accountId),
    now: () => new Date(),
    rows: supabaseDigestRows(sb),
    store: (accountId) => incidentStore(gate, sb, accountId),
    alerts: supabaseAlertStore(sb),
    weekly: supabaseSummaryStore(sb, () => undefined),
    mail,
    linkSecret: linkSecret(env),
    unsubscribeLinks: (secret, seatId, now) => unsubscribeLinks(secret, seatId, 'summary', now),
    send: (event) => inngest.send(event),
    log: (event, fields) => console.warn(JSON.stringify({ event, ...fields })),
  };
}
