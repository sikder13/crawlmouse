/**
 * The Pro to Agency upgrade on Pricing and on Plan & billing (V2_PRO_TO_AGENCY_UPGRADE). With the
 * switch off both views are what they were; on, an account that pays for Pro is offered its own
 * subscription's change, on either interval, and nobody else is.
 */
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { PricingScreen } from '../../../components/v2/screens/pricing/PricingScreen';
import { PlanScreen } from '../../../components/v2/screens/settings/PlanScreen';
import { FREE_START, type EntitlementSnapshot } from '../../billing/state-machine';
import { parseUpgrade } from '../../billing/upgrade-v2';
import { fixture } from '../fixtures';
import { pricingView, type PricingFlags, type PricingViewer } from './pricing';
import { settingsView } from './settings';

const NOW = new Date('2026-12-29T12:00:00Z');
const ID = 'a0000000-0000-4000-8000-00000000000a';
const OFF: PricingFlags = {
  accountDoor: true,
  checksPublic: true,
  billing: true,
  agencySales: true,
  directBuy: true,
};
const ON: PricingFlags = { ...OFF, upgrade: true };
const INTERVALS = ['month', 'year'] as const;

type Account = NonNullable<Extract<PricingViewer, { kind: 'signed_in' }>['account']>;
const viewer = (
  over: Partial<Account> = {},
  snapshot: Partial<EntitlementSnapshot> = {},
  held = false,
): PricingViewer => ({
  kind: 'signed_in',
  account: {
    id: ID,
    owner: true,
    tier: 'pro',
    snapshot: { ...FREE_START, state: 'pro', tier: 'pro', subscriptionId: 'sub_1', ...snapshot },
    customer: 'cus_1',
    followed: { status: 'active', ending: false, interval: 'month' },
    ...over,
  },
  agency: { held, used: null },
});
const agencyOf = (v: PricingViewer, interval: 'month' | 'year', flags: PricingFlags) =>
  pricingView(v, interval, NOW, flags).plans.find((p) => p.tier === 'agency')!;

const INELIGIBLE: [string, PricingViewer][] = [
  ['signed out', { kind: 'signed_out' }],
  ['not the owner', viewer({ owner: false })],
  ['set to end', viewer({ followed: { status: 'active', ending: true, interval: 'month' } })],
  ['past due', viewer({}, { state: 'past_due' })],
  [
    'Stripe trialing',
    viewer({ followed: { status: 'trialing', ending: false, interval: 'month' } }),
  ],
  ['no subscription', viewer({ followed: null }, { state: 'pro_trial', subscriptionId: null })],
  ['Agency on another account', viewer({}, {}, true)],
  ['on Agency', viewer({ tier: 'agency' }, { state: 'agency', tier: 'agency' })],
];

describe('Pricing', () => {
  it('with the switch off, a payer’s page has no upgrade', () => {
    for (const interval of INTERVALS) {
      const account: Partial<Account> = { ...(viewer() as { account: Account }).account };
      delete account.followed;
      const today = pricingView({ ...viewer(), account } as PricingViewer, interval, NOW, OFF);
      expect(pricingView(viewer(), interval, NOW, OFF)).toEqual(today);
      expect(JSON.stringify(today)).not.toContain('/api/billing/upgrade');
    }
  });

  it.each(INTERVALS)('%s: the Agency card upgrades to the interval it shows', (interval) => {
    const html = renderToStaticMarkup(
      <PricingScreen view={pricingView(viewer(), interval, NOW, ON)} />,
    );
    const doc = new JSDOM(html).window.document;
    const card = doc.querySelector('[aria-labelledby="plan-agency"]')!;
    const buttons = [...card.querySelectorAll('a, button')].map((b) => b.textContent);
    expect(buttons).toEqual(['Upgrade to Agency']);
    expect(card.textContent).not.toContain('trial');
    const form = card.querySelector('form')!;
    expect(form.getAttribute('action')).toBe('/api/billing/upgrade');
    const fields = Object.fromEntries(
      [...form.querySelectorAll('input')].map((i) => [i.name, i.value]),
    );
    expect(parseUpgrade({ kind: 'form', fields })).toEqual({ interval, accountId: ID });
    // Rule 3: the card's one orange button.
    expect(doc.querySelectorAll('[aria-labelledby^="plan-"] [data-v2-primary]')).toHaveLength(1);
  });

  it('with the switch off, says that Pro keeps billing beside the trial', () => {
    const note = (v: PricingViewer) => (agencyOf(v, 'month', OFF).action as { note: string }).note;
    expect(note(viewer())).toContain('Your Pro plan keeps billing until you cancel it.');
    expect(note({ kind: 'signed_out' })).not.toContain('keeps billing');
  });

  it('says what each change does to the billing period', () => {
    const terms =
      'Stripe shows what you pay today before you confirm. Time you already paid for on Pro is credited. Your sites and history stay.';
    const note = (from: 'month' | 'year', to: 'month' | 'year') => {
      const followed = { status: 'active', ending: false, interval: from };
      return (agencyOf(viewer({ followed }), to, ON).action as { note: string }).note;
    };
    expect(note('month', 'month')).toBe(terms);
    expect(note('year', 'year')).toBe(terms);
    expect(note('month', 'year')).toBe(`${terms} Yearly billing starts a new year today.`);
    expect(note('year', 'month')).toBe(
      `${terms} Monthly billing starts today. Credit left over from your yearly Pro pays the coming monthly invoices until it is used up.`,
    );
  });

  it.each(INELIGIBLE)('%s: the page is as with the switch off', (_, v) => {
    for (const interval of INTERVALS)
      expect(pricingView(v, interval, NOW, ON)).toEqual(pricingView(v, interval, NOW, OFF));
  });

  it.each(['billing', 'agencySales', 'checksPublic'] as const)('%s off: no upgrade', (flag) => {
    const flags = { ...ON, [flag]: false };
    expect(pricingView(viewer(), 'month', NOW, flags)).toEqual(
      pricingView(viewer(), 'month', NOW, { ...flags, upgrade: false }),
    );
  });
});

describe('Plan & billing', () => {
  const base = fixture('challenged-site');
  const id = base.accounts[0]!.id;
  type Options = NonNullable<Parameters<typeof settingsView>[2]>;
  const plan = (options: Options = {}, account: Partial<(typeof base)['accounts'][number]> = {}) =>
    settingsView(
      {
        ...base,
        accounts: base.accounts.map((a) =>
          a.id === id
            ? {
                ...a,
                state: 'pro' as const,
                state_history: [{ state: 'pro' as const, since: '2026-10-01T00:00:00Z' }],
                trial_ends_at: null,
                billing_period_months: 1 as const,
                renews_at: '2026-11-10T00:00:00Z',
                ...account,
              }
            : a,
        ),
      },
      { accountId: id, now: '2026-10-31T12:00:00Z' } as never,
      { role: 'owner', billingOpen: true, subscriptionStatus: 'active', ...options },
    );
  const on = (returned?: string): Options => ({ upgrade: { returned } });

  it('with the switch off, there is no upgrade and no notice', () => {
    expect(plan().plan).toMatchObject({ upgrade: null, notice: null });
    expect(renderToStaticMarkup(<PlanScreen data={plan()} />)).not.toContain('upgrade');
  });

  it.each([
    [1, 'month', ['Upgrade to Agency, $99 a month', 'Upgrade to Agency, $990 a year']],
    [12, 'year', ['Upgrade to Agency, $990 a year', 'Upgrade to Agency, $99 a month']],
  ] as const)('Pro by %d months: both choices, its own first', (months, own, labels) => {
    const view = plan(on(), { billing_period_months: months });
    const { choices, note } = view.plan.upgrade!;
    expect(choices.map((c) => c.label)).toEqual(labels);
    expect(choices.map((c) => c.primary)).toEqual([true, false]);
    expect(choices.map((c) => parseUpgrade({ kind: 'form', fields: c.fields })!.interval)).toEqual(
      own === 'month' ? ['month', 'year'] : ['year', 'month'],
    );
    expect(note).toContain(
      own === 'month' ? 'Yearly billing starts a new year today.' : 'Monthly billing starts today.',
    );
    const html = renderToStaticMarkup(<PlanScreen data={view} />);
    expect(html.split('data-v2-primary').length - 1).toBe(1);
  });

  it('says why where Pro is held and the upgrade waits', () => {
    const ending = plan({ ...on(), billingEnd: '2026-11-10T00:00:00Z' }).plan.upgrade!;
    expect(ending).toMatchObject({ choices: [] });
    expect(ending.note).toMatch(/^Pro is set to end on .+ keep Pro first\.$/);
    const pastDue = plan(
      { ...on(), subscriptionStatus: 'past_due' },
      {
        state: 'past_due',
        state_history: [
          { state: 'pro', since: '2026-10-01T00:00:00Z' },
          { state: 'past_due', since: '2026-10-30T00:00:00Z' },
        ],
      },
    ).plan.upgrade!;
    expect(pastDue).toMatchObject({ choices: [] });
    expect(pastDue.note).toContain('pay the open invoice');
  });

  it('offers nothing to a manager, or while billing is not open', () => {
    for (const over of [{ role: 'account_manager' as const }, { billingOpen: false }])
      expect(plan({ ...on('left'), ...over }).plan).toMatchObject({
        upgrade: null,
        notice: null,
      });
  });

  it('a plan set to end is kept from the page, with the switch off too', () => {
    const view = plan({ billingEnd: '2026-11-10T00:00:00Z' });
    expect(view.plan.undoCancel).toMatchObject({
      action: {
        label: 'Keep Pro',
        href: '/api/billing/cancel',
        method: 'post',
        fields: { accountId: id, keep: 'true' },
      },
      note: 'The plan then renews as before. Nothing is charged today.',
    });
    expect(plan().plan.undoCancel).toBeNull();
    expect(
      plan({ billingEnd: '2026-11-10T00:00:00Z', role: 'account_manager' }).plan.undoCancel,
    ).toBeNull();
    expect(plan({ billing: 'kept' }).plan.notice!.text).toBe(
      'Your plan is kept and renews as before.',
    );
    expect(
      plan({ billing: 'kept', billingEnd: '2026-11-10T00:00:00Z' }).plan.notice!.text,
    ).toContain('within a minute');
  });

  it('Free that still follows an unpaid subscription gets the portal, not a refused checkout', () => {
    const free = {
      state: 'free' as const,
      state_history: [
        { state: 'past_due' as const, since: '2026-10-01T00:00:00Z' },
        { state: 'free' as const, since: '2026-10-08T00:00:00Z' },
      ],
    };
    const { keep, settle } = plan({ subscriptionStatus: 'past_due' }, free).plan;
    expect(keep).toBeNull();
    expect(settle).toMatchObject({
      action: { href: '/api/billing/portal', fields: { accountId: id }, primary: true },
      note: 'Your last payment did not go through. Update your card and pay the open invoice, and your plan comes back.',
    });
    const over = plan({ subscriptionStatus: null }, free).plan;
    expect(over.settle).toBeNull();
    expect(over.keep!.href).toBe('/api/billing/checkout');
  });

  it('Agency says how to move to Pro, by email, and no other plan does', () => {
    const agency = plan(
      {},
      { state: 'agency', state_history: [{ state: 'agency', since: '2026-10-01T00:00:00Z' }] },
    );
    expect(agency.plan.toPro!.href).toMatch(/^mailto:support@crawlmouse\.com/);
    const html = renderToStaticMarkup(<PlanScreen data={agency} />);
    expect(html).toContain('starts when the period you paid for ends.');
    expect(plan().plan.toPro).toBeNull();
  });

  it('back from Stripe, says what the account shows now', () => {
    const notice = (returned: string, options: Options = {}, account = {}) =>
      plan({ ...on(returned), ...options }, account).plan.notice?.text ?? null;
    const agency = {
      state: 'agency' as const,
      state_history: [{ state: 'agency' as const, since: '2026-10-31T00:00:00Z' }],
    };
    expect(notice('confirmed')).toContain('It shows here within a minute');
    expect(notice('confirmed', {}, agency)).toBe(
      'Your upgrade went through. This account is on Agency.',
    );
    expect(notice('left')).toBe('You left without confirming the upgrade. Nothing changed.');
    // Nothing is claimed unchanged where the account has moved on.
    expect(notice('left', {}, agency)).toBeNull();
    expect(notice('unavailable')).toContain('Nothing was charged.');
    for (const other of ['', 'toString', '<b>']) expect(notice(other)).toBeNull();
    const html = renderToStaticMarkup(<PlanScreen data={plan(on('left'))} />);
    expect(html).toContain('data-v2-notice="left"');
  });
});
