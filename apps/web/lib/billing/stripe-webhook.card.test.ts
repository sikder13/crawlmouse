import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { payloads, stripeEvent, type FakeSubscription } from './stripe.fake';
import { webhookWorld, type WebhookPort, type WebhookWorld } from './webhook-db.pglite';

/**
 * The card on an account (note 032, portal gap 3): `accounts.card_last4`, which the account pages
 * read and nothing wrote. The verified webhook reads the card Stripe holds for the account's
 * customer after a checkout, a paid invoice, a card set up in the portal, or a change to the customer
 * or the subscription, and writes its last four digits alone. It runs before the ledger stamps the
 * event, so a processed event delivered again reads nothing; a card read that fails is reported and
 * never holds up the event.
 */

const BASE = 4_070_908_800;
const PORTS: readonly WebhookPort[] = ['postgrest', 'pglite'];

describe.each(PORTS)('the card’s last four, through the %s port', (port) => {
  let w: WebhookWorld;
  let n = 0;
  const id = (prefix: string) => `${prefix}_c${++n}`;
  beforeAll(async () => {
    w = await webhookWorld({ port });
  }, 300_000);
  beforeEach(() => {
    w.stripe.failReads = null;
    w.stripe.cardReads.length = 0;
    w.reports.length = 0;
  });

  const sub = (customer: string): FakeSubscription =>
    w.stripe.put({
      id: id('sub'),
      customer,
      status: 'active',
      plan: 'pro',
      interval: 'month',
      seats: 0,
      sites: 0,
      trialEnd: null,
      periodEnd: BASE + 30 * 86_400,
      cancelAtPeriodEnd: false,
    });
  const at = (k: number) => ({ id: id('evt'), created: BASE + k * 100 });
  const last4 = async (accountId: string) =>
    (
      await w.db.query<{ card_last4: string | null }>(
        `select card_last4 from public.accounts where id = $1`,
        [accountId],
      )
    ).rows[0]!.card_last4;

  /** A Pro account through a checkout, its card on file ending in `card`. */
  async function paid(card: string | null = '4242') {
    const customer = id('cus');
    const accountId = await w.account(customer);
    w.stripe.cards.set(customer, card);
    const s = sub(customer);
    const checkout = stripeEvent(
      'checkout.session.completed',
      payloads.checkout({
        session: id('cs'),
        accountId,
        customer,
        subscription: s.id,
        created: BASE,
      }),
      at(1),
    );
    expect((await w.deliver(checkout)).outcome).toBe('applied');
    return { accountId, customer, s, checkout };
  }

  it('a checkout writes the last four of the card it took', async () => {
    const { accountId, customer } = await paid('4242');
    expect(await last4(accountId)).toBe('4242');
    expect(w.stripe.cardReads.map((r) => r.customer)).toEqual([customer]);
  });

  it('reads the card of the subscription the account follows, the one Checkout set and Stripe charges (Q1, note 034)', async () => {
    const { accountId, customer, s } = await paid('1111');
    // The customer's invoice default and the subscription's default differ: the subscription's wins.
    w.stripe.subscriptionCards.set(s.id, '4444');
    w.stripe.cardReads.length = 0;
    await w.deliver(
      stripeEvent(
        'invoice.paid',
        payloads.invoice({ id: id('in'), customer, subscription: s.id }),
        at(7),
      ),
    );
    expect(w.stripe.cardReads).toEqual([{ customer, subscription: s.id }]);
    expect(await last4(accountId)).toBe('4444');
  });

  it.each([
    ['customer.updated', (c: string) => ({ id: c, object: 'customer' })],
    [
      'setup_intent.succeeded',
      (c: string) => ({ id: 'seti_1', object: 'setup_intent', customer: c }),
    ],
    [
      'customer.subscription.updated',
      (_c: string, s: string) => payloads.subscription(w.stripe.get(s)),
    ],
    [
      'invoice.paid',
      (c: string, s: string) => payloads.invoice({ id: 'in_1', customer: c, subscription: s }),
    ],
  ] as const)('a card changed in the portal is read again on %s', async (type, object) => {
    const { accountId, customer, s } = await paid('4242');
    w.stripe.cards.set(customer, '0005');
    await w.deliver(stripeEvent(type, object(customer, s.id), at(2)));
    expect(await last4(accountId)).toBe('0005');
  });

  it('a processed event delivered again reads no card', async () => {
    const { checkout } = await paid('4242');
    w.stripe.cardReads.length = 0;
    expect((await w.deliver(checkout)).outcome).toBe('duplicate');
    expect(w.stripe.cardReads).toEqual([]);
  });

  it('an event of another kind reads no card', async () => {
    const { customer, s } = await paid('4242');
    w.stripe.cardReads.length = 0;
    w.stripe.update(s.id, { status: 'past_due' });
    const failed = stripeEvent(
      'invoice.payment_failed',
      { ...payloads.invoice({ id: id('in'), customer, subscription: s.id }), attempt_count: 1 },
      at(3),
    );
    await w.deliver(failed);
    expect(w.stripe.cardReads).toEqual([]);
  });

  it('a customer no account holds: no read and nothing written', async () => {
    w.stripe.cards.set('cus_stranger', '1111');
    w.stripe.cardReads.length = 0;
    await w.deliver(
      stripeEvent('customer.updated', { id: 'cus_stranger', object: 'customer' }, at(4)),
    );
    expect(w.stripe.cardReads).toEqual([]);
  });

  it('a card removed, or an answer that is not four digits, leaves no last four', async () => {
    const { accountId, customer } = await paid('4242');
    for (const answer of [null, '424', '42424', 'abcd', '4242 ']) {
      await w.db.query(`update public.accounts set card_last4 = '4242' where id = $1`, [accountId]);
      w.stripe.cards.set(customer, answer);
      await w.deliver(stripeEvent('customer.updated', { id: customer, object: 'customer' }, at(5)));
      expect(await last4(accountId), String(answer)).toBeNull();
    }
  });

  it('a card read that fails is reported with ids alone, and the event still applies and is stamped', async () => {
    const { accountId, customer } = await paid('4242');
    w.stripe.failReads = new Error('Stripe is down: card 4000 0000 0000 0002');
    const e = stripeEvent('customer.updated', { id: customer, object: 'customer' }, at(6));
    expect((await w.deliver(e)).outcome).toBe('recorded');
    expect(await last4(accountId)).toBe('4242');
    const stamped = await w.db.query<{ processed_at: Date | null }>(
      `select processed_at from public.stripe_events where id = $1`,
      [e.id],
    );
    expect(stamped.rows[0]!.processed_at).not.toBeNull();
    const report = w.reports.find((r) => r.message.includes('card'));
    expect(report).toMatchObject({ eventId: e.id, accountId });
    expect(JSON.stringify(w.reports)).not.toContain('4000 0000');
    expect(JSON.stringify(w.reports)).not.toContain('0000 0002');
    for (const v of Object.values(report!.detail))
      expect(v === null || typeof v === 'string').toBe(true);
  });
});
