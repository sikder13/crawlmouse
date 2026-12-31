/**
 * S-644: the buy buttons beside the trials (V2_DIRECT_BUY) on Pricing and Home. With the switch off
 * both views are what they were; on, each button follows its interval, reads its price from the
 * price source, and reaches a checkout only where the checkout would sell.
 */
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PricingScreen } from '../../../components/v2/screens/pricing/PricingScreen';
import { FREE_START, type EntitlementSnapshot } from '../../billing/state-machine';
import { parseCheckout } from '../../billing/checkout-v2';
import { ALL_SHOWN } from '../features';
import { homePlans, type PlanDoors } from './home-plans';
import { pricingView, type PricingFlags, type PricingViewer } from './pricing';

const NOW = new Date('2026-12-29T12:00:00Z');
const ID = 'a0000000-0000-4000-8000-00000000000a';
const OPEN: PricingFlags = {
  accountDoor: true,
  checksPublic: true,
  billing: true,
  agencySales: true,
  directBuy: true,
};
const OUT: PricingViewer = { kind: 'signed_out' };
const signedIn = (
  snapshot: Partial<EntitlementSnapshot> = {},
  tier: 'free' | 'pro' | 'agency' = 'free',
  owner = true,
): PricingViewer => ({
  kind: 'signed_in',
  account: {
    id: ID,
    owner,
    tier,
    snapshot: { ...FREE_START, ...snapshot },
    customer: snapshot.subscriptionId ? 'cus_1' : null,
  },
  agency: { held: tier === 'agency', used: null },
});
const ON_TRIAL = signedIn(
  {
    state: 'pro_trial',
    tier: 'pro',
    trialVariant: 'no_card',
    trialEndsAt: new Date('2027-01-05T00:00:00Z'),
    trialUsedAt: NOW,
  },
  'pro',
);
const PAID = signedIn({ state: 'pro', tier: 'pro', subscriptionId: 'sub_1' }, 'pro');
const VIEWERS: [string, PricingViewer][] = [
  ['signed out', OUT],
  ['free', signedIn()],
  ['free, not the owner', signedIn({}, 'free', false)],
  ['trial used', signedIn({ trialUsedAt: NOW })],
  ['on the no-card trial', ON_TRIAL],
  ['paid Pro', PAID],
  ['paid Agency', signedIn({ state: 'agency', tier: 'agency', subscriptionId: 'sub_2' }, 'agency')],
];
const LABEL = {
  'pro month': 'Buy Pro, $19 a month',
  'pro year': 'Buy Pro, $190 a year',
  'agency month': 'Buy Agency, $99 a month',
  'agency year': 'Buy Agency, $990 a year',
};
const INTERVALS = ['month', 'year'] as const;
const PAIDS = ['pro', 'agency'] as const;

const planOf = (v: ReturnType<typeof pricingView>, tier: string) =>
  v.plans.find((p) => p.tier === tier)!;
const card = (html: string, tier: string) =>
  new JSDOM(html).window.document.querySelector(`[aria-labelledby="plan-${tier}"]`)!;

describe('Pricing with V2_DIRECT_BUY on', () => {
  it.each(INTERVALS)('%s: Pro and Agency show the trial and the buy button', (interval) => {
    const html = renderToStaticMarkup(
      <PricingScreen view={pricingView(OUT, interval, NOW, OPEN)} />,
    );
    const labels = (tier: string) =>
      [...card(html, tier).querySelectorAll('a, button')].map((b) => b.textContent);
    expect(labels('pro')).toEqual(['Start with 14 days of Pro', LABEL[`pro ${interval}`]]);
    expect(labels('agency')).toEqual(['Start a 14-day trial', LABEL[`agency ${interval}`]]);
    expect(labels('free')).toEqual(['Create a free account']);
    // The one orange button stays Pro's trial.
    for (const tier of ['free', 'pro', 'agency']) {
      const orange = [...card(html, tier).querySelectorAll('[data-v2-primary]')];
      expect(orange.map((b) => b.textContent)).toEqual(
        tier === 'pro' ? ['Start with 14 days of Pro'] : [],
      );
    }
  });

  it.each(INTERVALS)('%s: every viewer reads the headline the page has with it off', (interval) => {
    for (const [name, viewer] of VIEWERS) {
      const html = renderToStaticMarkup(
        <PricingScreen view={pricingView(viewer, interval, NOW, OPEN)} />,
      );
      const headings = [...new JSDOM(html).window.document.querySelectorAll('h1')];
      expect(
        headings.map((h) => h.textContent),
        name,
      ).toEqual(['Every audit is free. Pay when you want it watched.']);
      expect(html, name).not.toContain('Free to check. Paid when you want it watched.');
    }
  });

  it('writes the boards’ tags, notes and cancelling line', () => {
    const html = renderToStaticMarkup(
      <PricingScreen view={pricingView(OUT, 'month', NOW, OPEN)} />,
    );
    const doc = new JSDOM(html).window.document;
    const pro = card(html, 'pro').textContent!;
    expect(pro).toContain('14 days free, no card');
    expect(pro).toContain('No card for the 14 days. Buying skips the trial and starts today.');
    const agency = card(html, 'agency').textContent!;
    expect(agency).toContain('14-day trial, card needed');
    expect(agency).toContain(
      '5 seats included, $12 a seat a month beyond. $3 a month for each site from 26 to 50.',
    );
    expect(doc.body.textContent).toContain(
      'Cancel any time from Plan & billing. You keep access until the paid period ends. How refunds and cancelling work',
    );
    expect(doc.querySelector('a[href="/refunds"]')!.textContent).toBe(
      'How refunds and cancelling work',
    );
    const compare = doc.querySelector('a[href="#compare"]')!;
    expect(compare.textContent).toBe('Compare every feature');
    expect(doc.getElementById('compare')).not.toBeNull();
  });

  it('a person on the no-card trial can buy; a payer cannot buy again', () => {
    expect(planOf(pricingView(ON_TRIAL, 'year', NOW, OPEN), 'pro').buy).toMatchObject({
      kind: 'form',
      fields: { plan: 'pro', interval: 'year', accountId: ID },
    });
    expect(planOf(pricingView(ON_TRIAL, 'year', NOW, OPEN), 'pro').note).toBeNull();
    for (const tier of PAIDS)
      expect(planOf(pricingView(PAID, 'year', NOW, OPEN), tier).buy).toBeNull();
  });
});

describe('Pricing with the switch off is as it was', () => {
  it.each(VIEWERS)('%s: the same view as without the flag, and no new link', (_name, viewer) => {
    for (const interval of INTERVALS) {
      const before = { ...OPEN };
      delete before.directBuy;
      const off = pricingView(viewer, interval, NOW, { ...OPEN, directBuy: false });
      expect(off).toEqual(pricingView(viewer, interval, NOW, before));
      expect(planOf(off, 'agency').buy).toBeNull();
      expect(off.plans.map((p) => p.note)).toEqual([null, null, null]);
      const html = renderToStaticMarkup(<PricingScreen view={off} />);
      expect(html).not.toMatch(/\/refunds|Buy Agency|Buy Pro,|id="compare"/);
      expect(html).toContain('Every audit is free. Pay when you want it watched.');
    }
  });
});

// Every combination, so none is sampled away: viewer, plan, interval and each flag.
describe('property: the button’s target matches its interval and never leaks a checkout', () => {
  const BOOLS = [false, true];
  const FLAGS = BOOLS.flatMap((billing) =>
    BOOLS.flatMap((agencySales) =>
      BOOLS.flatMap((directBuy) =>
        BOOLS.flatMap((accountDoor) =>
          BOOLS.map((checksPublic) => ({
            billing,
            agencySales,
            directBuy,
            accountDoor,
            checksPublic,
          })),
        ),
      ),
    ),
  );

  it.each(VIEWERS)('Pricing, %s', (_name, viewer) => {
    for (const flags of FLAGS)
      for (const interval of INTERVALS)
        for (const plan of PAIDS) {
          const label = `${JSON.stringify(flags)} ${plan} ${interval}`;
          const p = planOf(pricingView(viewer, interval, NOW, flags), plan);
          const closed = !flags.billing || (plan === 'agency' && !flags.agencySales);
          if (closed) {
            expect(p.buy, label).toBeNull();
            expect(JSON.stringify(p.action), label).not.toContain('/api/billing/checkout');
            continue;
          }
          if (!flags.directBuy || p.buy === null) continue;
          expect(p.buy.label, label).toBe(LABEL[`${plan} ${interval}`]);
          if (p.buy.kind === 'link') {
            const next = new URL(p.buy.href, 'https://c.invalid').searchParams.get('next');
            expect(next, label).toBe(interval === 'year' ? '/pricing?interval=year' : '/pricing');
          } else {
            expect(p.buy.action, label).toBe('/api/billing/checkout');
            // The route takes these fields as they are.
            expect(parseCheckout({ kind: 'form', fields: p.buy.fields } as never), label).toEqual({
              plan,
              interval,
              accountId: ID,
            });
          }
        }
  });

  it('Home', () => {
    for (const billingOpen of BOOLS)
      for (const agencyHref of [null, '/agency-trial'])
        for (const directBuy of BOOLS) {
          const doors: PlanDoors = { signupHref: '/signup', agencyHref, billingOpen, directBuy };
          const [free, pro, agency] = homePlans(ALL_SHOWN, doors);
          const label = JSON.stringify(doors);
          expect(free!.buy, label).toBeUndefined();
          expect(pro!.buy !== undefined, label).toBe(directBuy && billingOpen);
          expect(agency!.buy !== undefined, label).toBe(
            directBuy && billingOpen && agencyHref !== null,
          );
          expect(JSON.stringify([free, pro, agency]), label).not.toContain('/api/billing');
        }
  });
});

describe('Home', () => {
  const DOORS: PlanDoors = {
    signupHref: '/signup',
    agencyHref: '/agency-trial',
    billingOpen: true,
  };

  it('on: monthly buttons, the yearly link and the note under them, the trials as they were', () => {
    const [, pro, agency] = homePlans(ALL_SHOWN, { ...DOORS, directBuy: true });
    expect(pro!.action!.label).toBe('Start with 14 days of Pro');
    expect(agency!.action!.label).toBe('Start a 14-day trial');
    expect(pro!.buy).toEqual({
      label: 'Buy Pro, $19 a month',
      href: '/pricing#plan-pro',
      yearly: {
        label: 'or $190 a year, two months free',
        href: '/pricing?interval=year#plan-pro',
      },
      note: 'No card for the 14 days. Buying skips the trial.',
    });
    expect(agency!.buy).toEqual({
      label: 'Buy Agency, $99 a month',
      href: '/pricing#plan-agency',
      yearly: {
        label: 'or $990 a year, two months free',
        href: '/pricing?interval=year#plan-agency',
      },
      note: 'The trial needs a card.',
    });
  });

  it('off: the plans are exactly what they were', () => {
    expect(homePlans(ALL_SHOWN, { ...DOORS, directBuy: false })).toEqual(
      homePlans(ALL_SHOWN, DOORS),
    );
    expect(homePlans(ALL_SHOWN, DOORS).some((p) => 'buy' in p)).toBe(false);
  });
});
