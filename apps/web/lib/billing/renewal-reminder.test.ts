import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { memoryLedger, memoryTransport } from '../v2/mail/memory';
import type { MailDeps } from '../v2/mail/send';
import {
  RENEWAL_PAGE,
  renewalAmount,
  renewalDue,
  renewalReminderKey,
  renewalsDue,
  sendRenewalReminder,
  supabaseRenewalReads,
  type RenewalOwner,
  type RenewalReads,
  type RenewingSubscription,
} from './renewal-reminder';

const NOW = new Date('2026-12-29T14:50:00.000Z');
const DAY = 86_400_000;
const inDays = (n: number) => new Date(NOW.getTime() + n * DAY);
const ACCOUNT = 'a0000000-0000-4000-8000-000000000001';
const OWNER = '0e6b8f2a-3c1d-4f5e-9a7b-2c8d1e0f3a4b';

const sub = (over: Partial<RenewingSubscription> = {}): RenewingSubscription => ({
  id: 'sub_1',
  accountId: ACCOUNT,
  status: 'active',
  plan: 'pro',
  interval: 'year',
  periodEnd: inDays(30),
  cancelAtPeriodEnd: false,
  endedAt: null,
  extraSeats: 0,
  extraSites: 0,
  ...over,
});

const owner = (over: Partial<RenewalOwner> = {}): RenewalOwner => ({
  userId: OWNER,
  email: 'qzx-renewal@inbox.example',
  timezone: 'UTC',
  marked: false,
  subscriptionId: 'sub_1',
  ...over,
});

/** A store that filters nothing itself, so what is left out is left out by the code under test. */
function world(subs: RenewingSubscription[], who: RenewalOwner | null = owner()) {
  const ledger = memoryLedger();
  const transport = memoryTransport();
  const mail: MailDeps = {
    ledger,
    transport,
    pepper: 'p'.repeat(40),
    now: () => NOW,
    log: () => {},
  };
  const reads: RenewalReads = {
    renewing: async (_after, _until, offset, size) => subs.slice(offset, offset + size),
    subscription: async (id) => subs.find((s) => s.id === id) ?? null,
    owner: async () => who,
    done: async (keys) =>
      new Set(keys.filter((k) => transport.sent.some((m) => m.idempotencyKey === k))),
  };
  return { reads, transport, deps: { reads, mail, allowed: () => true } };
}

describe('which subscriptions are due', () => {
  it.each([
    [31, false],
    [30.001, false],
    [30, true],
    [29, true],
    [23.001, true],
    [23, false],
    [7, false],
    [0, false],
  ])('a yearly plan that renews in %d days: %j', (days, due) => {
    expect(renewalDue(sub({ periodEnd: inDays(days) }), NOW)).toBe(due);
  });

  it.each<[string, Partial<RenewingSubscription>]>([
    ['monthly', { interval: 'month' }],
    ['set to cancel', { cancelAtPeriodEnd: true }],
    ['cancelled', { status: 'canceled', endedAt: inDays(-1) }],
    ['ended', { endedAt: inDays(-1) }],
    ['on a trial', { status: 'trialing' }],
    ['past due', { status: 'past_due' }],
    ['with no period', { periodEnd: null }],
  ])('leaves out one that is %s', async (_name, over) => {
    expect(renewalDue(sub(over), NOW)).toBe(false);
    const w = world([sub(over)]);
    expect(await renewalsDue(w.reads, NOW, 10)).toEqual([]);
    expect(await sendRenewalReminder(w.deps, 'sub_1', NOW)).toBe('not_due');
    expect(w.transport.sent).toEqual([]);
  });

  it('reads past a full page, and stops at the limit', async () => {
    const many = Array.from({ length: RENEWAL_PAGE + 5 }, (_, i) => sub({ id: `sub_${i}` }));
    const w = world(many);
    expect(await renewalsDue(w.reads, NOW, 500)).toEqual(many.map((s) => s.id));
    expect(await renewalsDue(w.reads, NOW, 3)).toEqual(['sub_0', 'sub_1', 'sub_2']);
  });
});

describe('the amount', () => {
  it('is the plan’s yearly price, with Agency’s extra seats and sites', () => {
    expect(renewalAmount(sub())).toBe(190);
    expect(renewalAmount(sub({ plan: 'agency' }))).toBe(990);
    expect(renewalAmount(sub({ plan: 'agency', extraSeats: 2, extraSites: 3 }))).toBe(
      990 + 2 * 120 + 3 * 30,
    );
  });
});

describe('sending', () => {
  it.each([
    ['pro', '$190'],
    ['agency', '$990'],
  ] as const)('%s: states the date, %s and the link to cancel', async (plan, price) => {
    const w = world([sub({ plan })]);
    expect(await sendRenewalReminder(w.deps, 'sub_1', NOW)).toBe('sent');
    const [mail] = w.transport.sent;
    expect(mail!.to).toBe('qzx-renewal@inbox.example');
    for (const part of [mail!.text, mail!.html]) {
      expect(part).toContain('Thu 28 Jan 2027');
      expect(part).toContain(price);
      expect(part).toContain('/settings/plan');
      expect(part).toMatch(/cancel in Settings before/);
    }
    expect(mail!.headers).not.toHaveProperty('List-Unsubscribe');
  });

  it('goes once per period: a second run and a retried step send nothing, the next year does', async () => {
    const s = sub();
    const w = world([s]);
    expect(await renewalsDue(w.reads, NOW, 10)).toEqual(['sub_1']);
    expect(await sendRenewalReminder(w.deps, 'sub_1', NOW)).toBe('sent');
    expect(await sendRenewalReminder(w.deps, 'sub_1', NOW)).toBe('done');
    expect(await renewalsDue(w.reads, inDays(1), 10)).toEqual([]);
    expect(w.transport.sent).toHaveLength(1);

    s.periodEnd = inDays(395);
    expect(await renewalsDue(w.reads, inDays(365), 10)).toEqual(['sub_1']);
    expect(await sendRenewalReminder(w.deps, 'sub_1', inDays(365))).toBe('sent');
    expect(new Set(w.transport.sent.map((m) => m.idempotencyKey))).toEqual(
      new Set([renewalReminderKey('sub_1', inDays(30)), renewalReminderKey('sub_1', inDays(395))]),
    );
  });

  it('reads the subscription again: one cancelled since the list was made gets nothing', async () => {
    const s = sub();
    const w = world([s]);
    expect(await renewalsDue(w.reads, NOW, 10)).toEqual(['sub_1']);
    s.cancelAtPeriodEnd = true;
    expect(await sendRenewalReminder(w.deps, 'sub_1', NOW)).toBe('not_due');
    expect(w.transport.sent).toEqual([]);
  });

  it.each<[string, RenewalOwner | null, string]>([
    ['a deleted account', owner({ marked: true }), 'not_due'],
    ['no account', null, 'not_due'],
    ['an orphaned subscription', owner({ subscriptionId: 'sub_other' }), 'not_due'],
    ['no owner address', owner({ email: null }), 'no_recipient'],
  ])('%s gets nothing', async (_name, who, outcome) => {
    const w = world([sub()], who);
    expect(await sendRenewalReminder(w.deps, 'sub_1', NOW)).toBe(outcome);
    expect(w.transport.sent).toEqual([]);
  });

  it('asks the switch about the owner, and claims nothing when it is off for them', async () => {
    const w = world([sub()]);
    const asked: (string | null)[] = [];
    const allowed = (id: string | null) => {
      asked.push(id);
      return false;
    };
    expect(await sendRenewalReminder({ ...w.deps, allowed }, 'sub_1', NOW)).toBe('not_allowed');
    expect(asked).toEqual([OWNER]);
    expect(w.transport.sent).toEqual([]);
  });
});

describe('the database read', () => {
  it('asks for active yearly subscriptions that will renew, inside the window', async () => {
    const calls: unknown[][] = [];
    const chain: unknown = new Proxy(
      {},
      {
        get(_t, name: string) {
          if (name === 'then') {
            return (done: (r: unknown) => unknown) => done({ data: [], error: null });
          }
          return (...args: unknown[]) => {
            calls.push([name, ...args]);
            return chain;
          };
        },
      },
    );
    const sb = chain as SupabaseClient;
    expect(await renewalsDue(supabaseRenewalReads(sb), NOW, 10)).toEqual([]);
    expect(calls).toEqual(
      expect.arrayContaining([
        ['from', 'subscriptions'],
        ['eq', 'interval', 'year'],
        ['eq', 'status', 'active'],
        ['eq', 'cancel_at_period_end', false],
        ['is', 'ended_at', null],
        ['gt', 'current_period_end', inDays(23).toISOString()],
        ['lte', 'current_period_end', inDays(30).toISOString()],
      ]),
    );
  });
});
