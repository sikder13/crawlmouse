/**
 * Pro to Agency on the subscription the account has, from Stripe's `customer.subscription.updated` to
 * the account: the four moves between monthly and yearly, through the handler over PGlite with every
 * migration. The account's sites, a paused one included, and its people are read back, and the yearly
 * renewal reminder follows the interval the change leaves.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { postgrestOver } from '../../__tests__/helpers/postgrest-pglite';
import { RENEWAL_REMINDER_DAYS } from './renewal-days';
import { renewalDue, supabaseRenewalReads } from './renewal-reminder';
import { payloads, stripeEvent, type FakeSubscription } from './stripe.fake';
import { webhookWorld, type WebhookWorld } from './webhook-db.pglite';

vi.mock('server-only', () => ({}));

const DAY = 86_400;
/** After any time the database stamps on its own. */
const BOUGHT = 4_070_908_800;
const UPGRADED = BOUGHT + 12 * DAY;
const PERIOD = { month: 30 * DAY, year: 365 * DAY } as const;
const at = (s: number) => new Date(s * 1000).toISOString();

let w: WebhookWorld;
beforeAll(async () => {
  w = await webhookWorld();
}, 120_000);
afterAll(async () => {
  await w?.db.close();
});

let n = 0;
/** An account that bought Pro at `BOUGHT`, with a running site, one the user paused, and a second seat. */
async function paidPro(interval: 'month' | 'year') {
  const id = `up${++n}`;
  const customer = `cus_${id}`;
  const accountId = await w.account(customer);
  const sub: FakeSubscription = w.stripe.put({
    id: `sub_${id}`,
    customer,
    status: 'active',
    plan: 'pro',
    interval,
    seats: 0,
    sites: 0,
    trialEnd: null,
    periodEnd: BOUGHT + PERIOD[interval],
    cancelAtPeriodEnd: false,
  });
  await w.deliver(
    stripeEvent(
      'checkout.session.completed',
      payloads.checkout({
        session: `cs_${id}`,
        accountId,
        customer,
        subscription: sub.id,
        created: BOUGHT - 30,
      }),
      { id: `evt_${id}_buy`, created: BOUGHT },
    ),
  );
  await w.db.query(
    `insert into public.sites (account_id, host, schedule_cadence, schedule_iso_weekday,
                               schedule_hour_local, paused_reason)
     values ($1, 'one.example', 'weekly', 1, 6, null), ($1, 'two.example', null, null, null, 'user')`,
    [accountId],
  );
  const second = `${customer}x`;
  await w.account(second);
  await w.db.query(
    `insert into public.seats (account_id, invited_email, role, status, accepted_at, user_id)
     select $1, 'second@example.org', 'developer', 'active', now(), id
       from auth.users where email = $2`,
    [accountId, `${second}@example.com`],
  );
  return { id, accountId, sub };
}

const all = async <T>(sql: string, accountId: string) =>
  (await w.db.query<T>(sql, [accountId])).rows;
const heldBy = async (accountId: string) => ({
  sites: await all(
    `select id, host, schedule_cadence, paused_reason, removed_at from public.sites
      where account_id = $1 order by host`,
    accountId,
  ),
  seats: await all(
    `select id, user_id, role, status from public.seats where account_id = $1 order by id`,
    accountId,
  ),
});

describe('Pro to Agency on the same subscription', () => {
  it.each([
    ['month', 'month', BOUGHT + PERIOD.month],
    ['month', 'year', UPGRADED + PERIOD.year],
    ['year', 'year', BOUGHT + PERIOD.year],
    ['year', 'month', UPGRADED + PERIOD.month],
  ] as const)('from Pro by the %s to Agency by the %s', async (from, to, periodEnd) => {
    const { id, accountId, sub } = await paidPro(from);
    const before = await heldBy(accountId);
    /** Whether the stored subscription's reminder is due a day into the window before `end`. */
    const reminded = async (end: number) => {
      const stored = await supabaseRenewalReads(postgrestOver(w.db)).subscription(sub.id);
      return renewalDue(stored!, new Date((end - (RENEWAL_REMINDER_DAYS - 1) * DAY) * 1000));
    };
    const proEnd = sub.periodEnd;
    expect(await reminded(proEnd)).toBe(from === 'year');

    // What Stripe holds once the change is confirmed: the same subscription, its price and period.
    w.stripe.update(sub.id, { plan: 'agency', interval: to, periodEnd });
    const outcome = await w.deliver(
      stripeEvent('customer.subscription.updated', payloads.subscription(w.stripe.get(sub.id)), {
        id: `evt_${id}_up`,
        created: UPGRADED,
      }),
    );
    expect(outcome).toMatchObject({ outcome: 'applied' });

    const [account] = await all<Record<string, unknown>>(
      `select state, tier, seat_limit, site_limit, competitor_limit, current_subscription_id, kind
         from public.accounts where id = $1`,
      accountId,
    );
    expect(account).toEqual({
      state: 'agency',
      tier: 'agency',
      seat_limit: 5,
      site_limit: 25,
      competitor_limit: 3,
      current_subscription_id: sub.id,
      kind: 'personal',
    });
    const subs = await all<Record<string, unknown>>(
      `select id, status, plan, interval, current_period_end from public.subscriptions
        where account_id = $1`,
      accountId,
    );
    expect(
      subs.map((s) => ({ ...s, current_period_end: new Date(s.current_period_end as string) })),
    ).toEqual([
      {
        id: sub.id,
        status: 'active',
        plan: 'agency',
        interval: to,
        current_period_end: new Date(at(periodEnd)),
      },
    ]);
    expect(await heldBy(accountId)).toEqual(before);
    expect(w.stripe.cancelled).toEqual([]);
    expect(w.stripe.alerts).toEqual([]);

    // The reminder is for the yearly plan the account is on now, and for no other date.
    expect(await reminded(periodEnd)).toBe(to === 'year');
    if (periodEnd !== proEnd) expect(await reminded(proEnd)).toBe(false);
  });

  it('an upgrade whose payment is still open leaves the account past due from Pro, then on Agency', async () => {
    const { id, accountId, sub } = await paidPro('month');
    const deliver = (event: string, created: number) =>
      w.deliver(
        stripeEvent('customer.subscription.updated', payloads.subscription(w.stripe.get(sub.id)), {
          id: `evt_${id}_${event}`,
          created,
        }),
      );
    const plan = async () =>
      (
        await all<Record<string, unknown>>(
          `select state, past_due_tier, site_limit from public.accounts where id = $1`,
          accountId,
        )
      )[0];
    w.stripe.update(sub.id, { plan: 'agency', status: 'past_due' });
    await deliver('open', UPGRADED);
    expect(await plan()).toEqual({ state: 'past_due', past_due_tier: 'pro', site_limit: 5 });
    w.stripe.update(sub.id, { status: 'active' });
    await deliver('paid', UPGRADED + 60);
    expect(await plan()).toEqual({ state: 'agency', past_due_tier: null, site_limit: 25 });
  });
});
