import type Stripe from 'stripe';
import { describe, expect, it, vi } from 'vitest';
import { stripeReads } from './stripe-webhook';

/**
 * The card read the webhook makes (note 032): the subscription's default payment method, which is
 * what Stripe charges, else the customer's invoice default. A card's last four alone come back:
 * never its brand, expiry or fingerprint, and nothing for a method that is not a card.
 */

const card = (last4: string) => ({
  id: 'pm_1',
  object: 'payment_method',
  type: 'card',
  card: { last4, brand: 'visa', exp_month: 12, exp_year: 2030, fingerprint: 'fp_secret' },
});

function client(o: { subPm?: unknown; customerPm?: unknown; deleted?: boolean }) {
  const subscriptions = {
    retrieve: vi.fn(async () => ({ id: 'sub_1', default_payment_method: o.subPm ?? null })),
  };
  const customers = {
    retrieve: vi.fn(async () =>
      o.deleted
        ? { id: 'cus_1', deleted: true }
        : { id: 'cus_1', invoice_settings: { default_payment_method: o.customerPm ?? null } },
    ),
  };
  const stripe = { subscriptions, customers, charges: { retrieve: vi.fn() } } as unknown as Stripe;
  return { reads: stripeReads(stripe), subscriptions, customers };
}

describe('stripeReads().cardLast4', () => {
  it('the subscription’s card first, expanded, and the customer is not read', async () => {
    const c = client({ subPm: card('1111'), customerPm: card('2222') });
    expect(await c.reads.cardLast4('cus_1', 'sub_1')).toBe('1111');
    expect(c.subscriptions.retrieve).toHaveBeenCalledWith('sub_1', {
      expand: ['default_payment_method'],
    });
    expect(c.customers.retrieve).not.toHaveBeenCalled();
  });

  it('else the customer’s invoice default, expanded', async () => {
    const c = client({ customerPm: card('2222') });
    expect(await c.reads.cardLast4('cus_1', 'sub_1')).toBe('2222');
    expect(c.customers.retrieve).toHaveBeenCalledWith('cus_1', {
      expand: ['invoice_settings.default_payment_method'],
    });
  });

  it('with no subscription followed, the customer’s', async () => {
    const c = client({ customerPm: card('3333') });
    expect(await c.reads.cardLast4('cus_1', null)).toBe('3333');
    expect(c.subscriptions.retrieve).not.toHaveBeenCalled();
  });

  it('null for a method that is not a card, an unexpanded id, none on file, or a deleted customer', async () => {
    expect(
      await client({ customerPm: { id: 'pm_2', type: 'sepa_debit' } }).reads.cardLast4(
        'cus_1',
        null,
      ),
    ).toBeNull();
    expect(await client({ customerPm: 'pm_3' }).reads.cardLast4('cus_1', null)).toBeNull();
    expect(await client({}).reads.cardLast4('cus_1', 'sub_1')).toBeNull();
    expect(await client({ deleted: true }).reads.cardLast4('cus_1', null)).toBeNull();
  });

  it('answers a string, never the card object', async () => {
    const out = await client({ subPm: card('1111') }).reads.cardLast4('cus_1', 'sub_1');
    expect(typeof out).toBe('string');
    expect(JSON.stringify(out)).not.toMatch(/visa|2030|fp_secret/);
  });
});
