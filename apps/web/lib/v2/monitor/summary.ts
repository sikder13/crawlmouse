/**
 * The weekly summary's work (CC-28 D6), behind ports. `due_summary_accounts` answers the paid,
 * unmarked accounts whose Monday 08:00 hour it is in their zone, with the ISO week and the Monday that
 * starts it; the summary covers the week before, from the Monday before that, read in the same zone
 * (`weekBefore`, so a week that crosses a clock change is still Monday to Monday).
 *
 * `sendSummary` sends nothing to an account marked for deletion, nothing for a week with no change and
 * no check (a `baseline` row is not a change of the site), and nothing without `EMAIL_LINK_SECRET` (Q6,
 * logged); otherwise one email per recipient seat (`summary_recipients`), keyed
 * `summary:<accountId>:<weekKey>:<seatId>`, with List-Unsubscribe for that seat. A seat's summary
 * reads only the sites its client scope covers: their changes when any changed, else a quiet week when
 * any of them was checked, else nothing.
 */
import { unsubscribeHeaders } from '../mail/headers';
import type { UnsubscribeLinks } from '../mail/links';
import { send, type MailDeps } from '../mail/send';
import { sendEach, type SeatOutcome } from './alerts';
import { weeklySummaryTemplate, type SummarySite } from '../mail/templates/weekly-summary';
import { listedChanges } from '../view/listed-changes';

export interface SummaryDue {
  accountId: string;
  /** "2026-W47": the ISO week of the Monday the summary is sent, in the account's zone. */
  weekKey: string;
  /** That Monday 00:00 in the account's zone: the end of the week the summary covers. */
  weekStart: string;
}

export interface SummaryStore {
  /**
   * Up to `limit` accounts due at `now`, in account-id order, after the account `after` (null: from
   * the first): a page of `due_summary_accounts`.
   */
  due(now: Date, after: string | null, limit: number): Promise<SummaryDue[]>;
  /** The account's zone and whether it is marked for deletion; null when there is no such account. */
  account(accountId: string): Promise<{ marked: boolean; zone: string } | null>;
  /** The account's live sites' changes detected in [since, until), baselines left out. */
  sites(accountId: string, since: string, until: string): Promise<SummarySite[]>;
  /** Each recipient seat, with the sites it may read; `sites` null for every site (`summary_recipients`). */
  recipients(accountId: string): Promise<SummaryRecipient[]>;
}

export interface SummaryRecipient {
  seatId: string;
  email: string;
  sites: readonly string[] | null;
}

export interface SummaryDeps {
  store: SummaryStore;
  mail: MailDeps;
  linkSecret: string | null;
  /** The seat's unsubscribe page (footer) and RFC 8058 one-click target (header) for this kind. */
  unsubscribeLinks(secret: string, seatId: string, now: Date): UnsubscribeLinks;
  capture(accountId: string, properties: { sites: number; changes: number }): Promise<void>;
  log(event: 'summary.no_link_secret', fields: Readonly<Record<string, string>>): void;
  now(): Date;
}

export type SummaryAnswer =
  | { skip: 'no_account' | 'marked' | 'empty' | 'no_link_secret' | 'no_recipients' }
  | { sent: number; outcomes: SeatOutcome[] };

/** The offset of `zone` from UTC at `ms`, in milliseconds. */
function offsetMs(zone: string, ms: number): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
      .formatToParts(new Date(ms))
      .map((x) => [x.type, x.value]),
  );
  const local = Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!);
  return local - (ms - (ms % 1000));
}

const WEEK_MS = 7 * 86_400_000;

/** The same local time one calendar week before `iso`, in `zone`. */
export function weekBefore(iso: string, zone: string): string {
  const end = Date.parse(iso);
  const guess = end - WEEK_MS;
  return new Date(guess + offsetMs(zone, end) - offsetMs(zone, guess)).toISOString();
}

/**
 * One page of the due list, after the last account of the page before: keyed on the account id, not
 * an offset, so an account that stops being due between two pages moves no other account across the
 * page boundary.
 */
export async function duePage(
  store: SummaryStore,
  now: Date,
  after: string | null,
  limit: number,
): Promise<SummaryDue[]> {
  return store.due(now, after, limit);
}

export async function sendSummary(deps: SummaryDeps, due: SummaryDue): Promise<SummaryAnswer> {
  const account = await deps.store.account(due.accountId);
  if (account === null) return { skip: 'no_account' };
  if (account.marked) return { skip: 'marked' };
  const since = weekBefore(due.weekStart, account.zone);
  // The changes a reader is shown and counted (F-302): a week of letter-held grade rows only is quiet.
  const all = (await deps.store.sites(due.accountId, since, due.weekStart)).map((s) => ({
    ...s,
    changes: listedChanges(s.changes),
  }));
  const sites = all.filter((s) => s.changes.length > 0);
  const said = (list: typeof all) =>
    list.some((s) => s.changes.length > 0)
      ? list.filter((s) => s.changes.length > 0)
      : list.some((s) => (s.checked ?? 0) > 0)
        ? list
        : [];
  if (said(all).length === 0) return { skip: 'empty' };
  if (deps.linkSecret === null) {
    deps.log('summary.no_link_secret', { account: due.accountId });
    return { skip: 'no_link_secret' };
  }
  const secret = deps.linkSecret;
  // Each seat reads only the sites its client scope covers: their changes, or a quiet week when none
  // of them changed and one was checked, or nothing.
  const recipients = (await deps.store.recipients(due.accountId))
    .map((r) => ({
      ...r,
      sites: said(r.sites === null ? all : all.filter((s) => r.sites!.includes(s.siteId))),
    }))
    .filter((r) => r.sites.length > 0);
  if (recipients.length === 0) return { skip: 'no_recipients' };
  const now = deps.now();
  const { outcomes, retry } = await sendEach(recipients, (r) => {
    const links = deps.unsubscribeLinks(secret, r.seatId, now);
    return send(deps.mail, {
      kind: 'weekly_summary',
      to: r.email,
      idempotencyKey: `summary:${due.accountId}:${due.weekKey}:${r.seatId}`,
      accountId: due.accountId,
      render: async () =>
        weeklySummaryTemplate({
          since,
          until: due.weekStart,
          zone: account.zone,
          sites: r.sites,
          unsubscribeUrl: links.page,
        }),
      headers: () => unsubscribeHeaders({ url: links.oneClick }),
    });
  });
  // Every seat had its attempt this run; a retry now moves only the seats not yet sent.
  if (retry !== null) throw retry;
  const sent = outcomes.filter((o) => o === 'sent').length;
  // Counted on the run that completes, so a summary first sent by a run that then failed counts.
  if (outcomes.some((o) => o === 'sent' || o === 'done')) {
    await deps.capture(due.accountId, {
      sites: sites.length,
      changes: sites.reduce((n, s) => n + s.changes.length, 0),
    });
  }
  return { sent, outcomes };
}
