/**
 * Which yearly subscriptions get the renewal reminder, and its sending (inngest/renewal-reminder.ts
 * runs it once a day). A subscription is due from RENEWAL_REMINDER_DAYS before its period ends until
 * RENEWAL_CATCH_UP_DAYS later, so a day the job did not run is made up and nobody is told a week
 * before the charge for the first time. Only an active yearly subscription that will renew counts:
 * monthly, trialing, past due, ended, and one set to cancel are left out.
 *
 * One reminder a period: the ledger key names the subscription and the end of its period, so a second
 * run, or a retried step, sends nothing, and next year's period has a key of its own.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { send, type MailDeps, type SendOutcome } from '../v2/mail/send';
import { yearlyRenewal } from '../v2/mail/templates/yearly-renewal';
import { AGENCY_YEARLY, EXTRA_SEAT_YEARLY, EXTRA_SITE_YEARLY, PRO_YEARLY } from './prices';

const DAY_MS = 86_400_000;
/** How long before a yearly renewal its reminder goes. */
export const RENEWAL_REMINDER_DAYS = 30;
/** How many days after that a reminder that did not go is still sent. */
export const RENEWAL_CATCH_UP_DAYS = 7;
/** Subscriptions read at a time when looking for reminders still to send. */
export const RENEWAL_PAGE = 50;
/** `claim_email_send` tries a mail this many times, then answers that it is done. */
const MAIL_ATTEMPTS = 3;

export interface RenewingSubscription {
  id: string;
  accountId: string;
  status: string;
  plan: 'pro' | 'agency';
  interval: 'month' | 'year';
  periodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  endedAt: Date | null;
  extraSeats: number;
  extraSites: number;
}

export interface RenewalOwner {
  userId: string | null;
  email: string | null;
  timezone: string;
  /** The account is deleted, or its deletion is confirmed. */
  marked: boolean;
  /** The subscription the account follows; another one of its is an orphan the webhook cancels. */
  subscriptionId: string | null;
}

export interface RenewalReads {
  /** Subscriptions that may be due with a period ending in `(after, until]`, soonest first. */
  renewing(after: Date, until: Date, offset: number, size: number): Promise<RenewingSubscription[]>;
  subscription(id: string): Promise<RenewingSubscription | null>;
  owner(accountId: string): Promise<RenewalOwner | null>;
  /** Which of these keys the ledger is finished with: sent, suppressed, or out of tries. */
  done(keys: readonly string[]): Promise<ReadonlySet<string>>;
}

export const renewalReminderKey = (subscriptionId: string, periodEnd: Date): string =>
  `renewal_reminder:${subscriptionId}:${periodEnd.toISOString()}`;

function windowAt(at: Date): { after: Date; until: Date } {
  const until = at.getTime() + RENEWAL_REMINDER_DAYS * DAY_MS;
  return { after: new Date(until - RENEWAL_CATCH_UP_DAYS * DAY_MS), until: new Date(until) };
}

/** Whether this subscription's reminder is due at `at`. */
export function renewalDue(
  s: RenewingSubscription,
  at: Date,
): s is RenewingSubscription & { periodEnd: Date } {
  const { after, until } = windowAt(at);
  return (
    s.interval === 'year' &&
    s.status === 'active' &&
    !s.cancelAtPeriodEnd &&
    s.endedAt === null &&
    s.periodEnd !== null &&
    s.periodEnd > after &&
    s.periodEnd <= until
  );
}

/** What the renewal charges before tax, in whole dollars: the plan, and Agency's extras. */
export const renewalAmount = (
  s: Pick<RenewingSubscription, 'plan' | 'extraSeats' | 'extraSites'>,
): number =>
  s.plan === 'pro'
    ? PRO_YEARLY
    : AGENCY_YEARLY + s.extraSeats * EXTRA_SEAT_YEARLY + s.extraSites * EXTRA_SITE_YEARLY;

/** The subscriptions whose reminder is due at `at` and has not gone, at most `limit`. */
export async function renewalsDue(reads: RenewalReads, at: Date, limit: number): Promise<string[]> {
  const { after, until } = windowAt(at);
  const due: string[] = [];
  for (let offset = 0; due.length < limit; offset += RENEWAL_PAGE) {
    const page = await reads.renewing(after, until, offset, RENEWAL_PAGE);
    const open = page.filter((s) => renewalDue(s, at));
    const done =
      open.length === 0
        ? new Set<string>()
        : await reads.done(open.map((s) => renewalReminderKey(s.id, s.periodEnd!)));
    for (const s of open) {
      if (due.length < limit && !done.has(renewalReminderKey(s.id, s.periodEnd!))) due.push(s.id);
    }
    if (page.length < RENEWAL_PAGE) break;
  }
  return due;
}

export interface RenewalSendDeps {
  reads: RenewalReads;
  mail: MailDeps;
  /** Whether the switch is on for the account's owner (`renewalEmailFor`). */
  allowed(userId: string | null): boolean;
}

/**
 * Sends one subscription's reminder, on the subscription as it is read now: one cancelled since the
 * list was made is `not_due`, and nothing is claimed for it.
 */
export async function sendRenewalReminder(
  deps: RenewalSendDeps,
  subscriptionId: string,
  at: Date,
): Promise<SendOutcome | 'not_due' | 'not_allowed' | 'no_recipient'> {
  const s = await deps.reads.subscription(subscriptionId);
  if (s === null || !renewalDue(s, at)) return 'not_due';
  const owner = await deps.reads.owner(s.accountId);
  if (owner === null || owner.marked || owner.subscriptionId !== s.id) return 'not_due';
  if (!deps.allowed(owner.userId)) return 'not_allowed';
  if (owner.email === null) return 'no_recipient';
  return send(deps.mail, {
    kind: 'renewal_reminder',
    to: owner.email,
    idempotencyKey: renewalReminderKey(s.id, s.periodEnd),
    accountId: s.accountId,
    render: async () =>
      yearlyRenewal({
        plan: s.plan,
        renewsAt: s.periodEnd.toISOString(),
        timezone: owner.timezone,
        amount: renewalAmount(s),
      }),
  });
}

const date = z
  .string()
  .nullable()
  .transform((v) => (v === null ? null : new Date(v)));
const SubscriptionRow = z.object({
  id: z.string(),
  account_id: z.string(),
  status: z.string(),
  plan: z.enum(['pro', 'agency']),
  interval: z.enum(['month', 'year']),
  current_period_end: date,
  cancel_at_period_end: z.boolean(),
  ended_at: date,
  seat_quantity: z.number(),
  extra_site_quantity: z.number(),
});
const COLUMNS = Object.keys(SubscriptionRow.shape).join(', ');

const toSubscription = (row: unknown): RenewingSubscription => {
  const r = SubscriptionRow.parse(row);
  return {
    id: r.id,
    accountId: r.account_id,
    status: r.status,
    plan: r.plan,
    interval: r.interval,
    periodEnd: r.current_period_end,
    cancelAtPeriodEnd: r.cancel_at_period_end,
    endedAt: r.ended_at,
    extraSeats: r.seat_quantity,
    extraSites: r.extra_site_quantity,
  };
};

/** The reads through PostgREST; `sb` must be the service-role client. */
export function supabaseRenewalReads(sb: SupabaseClient): RenewalReads {
  const check = (what: string, error: { message: string } | null) => {
    if (error) throw new Error(`renewal reminder: ${what} read failed: ${error.message}`);
  };
  return {
    async renewing(after, until, offset, size) {
      const { data, error } = await sb
        .from('subscriptions')
        .select(COLUMNS)
        .eq('interval', 'year')
        .eq('status', 'active')
        .eq('cancel_at_period_end', false)
        .is('ended_at', null)
        .gt('current_period_end', after.toISOString())
        .lte('current_period_end', until.toISOString())
        .order('current_period_end', { ascending: true })
        .order('id', { ascending: true })
        .range(offset, offset + size - 1);
      check('subscriptions', error);
      return (data ?? []).map(toSubscription);
    },
    async subscription(id) {
      const { data, error } = await sb
        .from('subscriptions')
        .select(COLUMNS)
        .eq('id', id)
        .maybeSingle();
      check('subscription', error);
      return data === null ? null : toSubscription(data);
    },
    async owner(accountId) {
      const account = await sb
        .from('accounts')
        .select('timezone, deleted_at, deletion_confirmed_at, current_subscription_id')
        .eq('id', accountId)
        .maybeSingle();
      check('account', account.error);
      if (account.data === null) return null;
      const seat = await sb
        .from('seats')
        .select('user_id')
        .eq('account_id', accountId)
        .eq('role', 'owner')
        .eq('status', 'active')
        .maybeSingle();
      check('seat', seat.error);
      const userId = (seat.data as { user_id: string } | null)?.user_id ?? null;
      let email: string | null = null;
      if (userId !== null) {
        const user = await sb.from('users').select('email').eq('id', userId).maybeSingle();
        check('user', user.error);
        email = (user.data as { email: string } | null)?.email ?? null;
      }
      const a = account.data as {
        timezone: string;
        deleted_at: string | null;
        deletion_confirmed_at: string | null;
        current_subscription_id: string | null;
      };
      return {
        userId,
        email,
        timezone: a.timezone,
        marked: a.deleted_at !== null || a.deletion_confirmed_at !== null,
        subscriptionId: a.current_subscription_id,
      };
    },
    async done(keys) {
      const { data, error } = await sb
        .from('email_sends')
        .select('idempotency_key, status, attempts')
        .in('idempotency_key', [...keys]);
      check('ledger', error);
      return new Set(
        ((data ?? []) as { idempotency_key: string; status: string; attempts: number }[])
          .filter(
            (r) => r.status === 'sent' || r.status === 'suppressed' || r.attempts >= MAIL_ATTEMPTS,
          )
          .map((r) => r.idempotency_key),
      );
    },
  };
}
