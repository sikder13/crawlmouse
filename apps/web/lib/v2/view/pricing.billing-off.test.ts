/**
 * RC-01: `/pricing` is served with V2_BILLING off, so no button on it may reach a route that takes a
 * card or answers 404 while billing is off, and no sentence may promise what only runs with it on.
 */
import { describe, expect, it } from 'vitest';
import { FREE_START } from '../../billing/state-machine';
import { GATES } from '../../entitlement-v2';
import { AUDIT_TTL_DAYS } from '../../limits';
import { numberWord } from '../words';
import { pricingView, type PlanAction, type PricingViewer } from './pricing';

const NOW = new Date('2026-11-22T12:00:00Z');
const OFF = { accountDoor: true, checksPublic: true, billing: false, agencySales: true };
const ON = { ...OFF, billing: true };

const account = (tier: 'free' | 'pro' | 'agency', owner = true) => ({
  id: 'acct-1',
  owner,
  tier,
  snapshot: FREE_START,
  customer: 'cus_1',
});

const VIEWERS: PricingViewer[] = [
  { kind: 'signed_out' },
  { kind: 'signed_in', account: null, agency: { held: false, used: null } },
  { kind: 'signed_in', account: account('free'), agency: { held: false, used: null } },
  { kind: 'signed_in', account: account('free', false), agency: { held: false, used: null } },
  { kind: 'signed_in', account: account('pro'), agency: { held: false, used: null } },
  {
    kind: 'signed_in',
    account: account('free'),
    agency: { held: false, used: { account: { id: 'a2', snapshot: FREE_START, customer: null } } },
  },
  { kind: 'signed_in', account: account('agency'), agency: { held: true, used: null } },
  // A subscription is kept, so with billing on Pro's button is the portal.
  {
    kind: 'signed_in',
    account: {
      ...account('free'),
      snapshot: { ...FREE_START, trialUsedAt: NOW, subscriptionId: 'sub_1' },
    },
    agency: { held: false, used: null },
  },
  // The Pro trial is used, so with billing on Pro's button is the paid checkout.
  {
    kind: 'signed_in',
    account: { ...account('free'), snapshot: { ...FREE_START, trialUsedAt: NOW } },
    agency: { held: false, used: null },
  },
];

const targets = (a: PlanAction): string[] =>
  a.kind === 'link' ? [a.href] : a.kind === 'form' ? [a.action] : [];

const taggedText = (t: { text: string }) => t.text;
const allText = (v: ReturnType<typeof pricingView>) =>
  [
    taggedText(v.title),
    ...v.lead.map(taggedText),
    ...v.crawlers.map(taggedText),
    ...v.annual.map(taggedText),
    v.after.title,
    ...v.after.lead.map(taggedText),
    ...v.after.rows.map(([, t]) => t.text),
    ...v.why.text.map(taggedText),
    ...v.faq.items.map((i) => i.a.text),
    ...v.plans.flatMap((p) => [
      p.tag,
      p.description.text,
      ...p.rows.map(taggedText),
      p.action.note,
      ...(p.action.kind === 'note' ? [] : [p.action.label]),
    ]),
  ].join(' ');

describe('pricingView with billing off (RC-01)', () => {
  it.each(VIEWERS.map((v, i) => [i, v] as const))(
    'viewer %i: no button reaches checkout, the portal or the agency trial',
    (_i, viewer) => {
      for (const interval of ['month', 'year'] as const) {
        const reached = pricingView(viewer, interval, NOW, OFF).plans.flatMap((p) =>
          [p.action, ...(p.buy ? [p.buy] : [])].flatMap(targets),
        );
        expect(reached.filter((t) => /billing\/(checkout|portal)|agency-trial/.test(t))).toEqual(
          [],
        );
      }
    },
  );

  it('a signed-out visitor sees Agency as the design file draws it: Opens shortly, not a button', () => {
    const agency = pricingView({ kind: 'signed_out' }, 'month', NOW, OFF).plans.find(
      (p) => p.tier === 'agency',
    )!;
    // pricing-hifi.html:726 and :767, a dimmed span.btn (note 111).
    expect(agency.action).toMatchObject({ kind: 'waiting', label: 'Opens shortly' });
    expect(agency.action.note).toMatch(/opens shortly/i);
    expect(agency.tag).toMatch(/opens shortly/i);
  });

  it('the no-card Pro trial stays on offer, because its route works with billing off', () => {
    const viewer = VIEWERS[2]!;
    const pro = pricingView(viewer, 'month', NOW, OFF).plans.find((p) => p.tier === 'pro')!;
    expect(pro.action).toMatchObject({ kind: 'form', action: '/api/billing/pro-trial/start' });
  });

  it('the viewer whose Pro trial is used reaches checkout with billing on, and not with it off', () => {
    const viewer = VIEWERS[VIEWERS.length - 1]!;
    const pro = (f: typeof OFF) =>
      pricingView(viewer, 'month', NOW, f).plans.find((p) => p.tier === 'pro')!.action;
    expect(targets(pro(ON))).toEqual(['/api/billing/checkout']);
    expect(pro(OFF)).toEqual({ kind: 'note', note: 'Paid plans open shortly' });
  });

  it.each(VIEWERS.map((v, i) => [i, v] as const))(
    'viewer %i: promises no reminder, charge, renewal or self-serve cancel',
    (_i, viewer) => {
      for (const interval of ['month', 'year'] as const) {
        const text = allText(pricingView(viewer, interval, NOW, OFF));
        expect(text).not.toMatch(
          /days before|remind|charge|renew|billed|card on file|card required|card (?:is )?taken|takes the card|if you cancel|nothing to cancel/i,
        );
      }
    },
  );

  it('says the weekly summary is Pro’s, because Free accounts are not sent one', () => {
    const faq = pricingView({ kind: 'signed_out' }, 'month', NOW, OFF).faq.items;
    expect(faq.find((i) => i.q === 'Which emails will I get?')!.a.text).toContain(
      'on Pro or during its trial, a weekly summary',
    );
  });

  it.each([OFF, ON])('Agency lists what is built before what is coming (%j)', (flags) => {
    const rows = pricingView({ kind: 'signed_out' }, 'month', NOW, flags).plans.find(
      (p) => p.tier === 'agency',
    )!.rows;
    const firstComing = rows.findIndex((r) => r.coming);
    expect(firstComing).toBeGreaterThan(0);
    expect(rows.slice(firstComing).every((r) => r.coming)).toBe(true);
  });

  it.each([OFF, ON])('claims no condensing of old evidence, which no job does (%j)', (flags) => {
    for (const viewer of VIEWERS) {
      expect(allText(pricingView(viewer, 'month', NOW, flags))).not.toMatch(
        /condens|older than \d+ days/i,
      );
    }
  });

  it('does not say checks come back by themselves when paid plans open', () => {
    const rows = pricingView({ kind: 'signed_out' }, 'month', NOW, OFF).after.rows;
    const other = rows.find(([what]) => what === 'Other sites')![1].text;
    expect(other).toContain(
      `choosing Pro, once paid plans open, restarts up to ${numberWord(GATES.pro.sites)}`,
    );
    expect(other).not.toMatch(/stop until/i);
  });

  it.each([OFF, ON])(
    'Free promises to keep its own site’s audits, not every audit (%j)',
    (flags) => {
      const free = pricingView({ kind: 'signed_out' }, 'month', NOW, flags).plans.find(
        (p) => p.tier === 'free',
      )!;
      const kept = free.rows.find((r) => r.label === 'kept')!.text;
      expect(kept).toBe(
        `Audits of the site you keep, with evidence and link map; audits from the earlier version last ${AUDIT_TTL_DAYS} days`,
      );
    },
  );

  it('tells someone who already pays where to go', () => {
    const faq = pricingView({ kind: 'signed_out' }, 'month', NOW, OFF).faq.items;
    expect(faq.find((i) => i.q === 'Can I cancel?')!.a.text).toContain('support@crawlmouse.com');
  });

  it('the portal is reached with billing on and not with it off', () => {
    const viewer = VIEWERS[VIEWERS.length - 2]!;
    const pro = (f: typeof OFF) =>
      pricingView(viewer, 'month', NOW, f).plans.find((p) => p.tier === 'pro')!.action;
    expect(targets(pro(ON))).toEqual(['/api/billing/portal']);
    expect(targets(pro(OFF))).toEqual([]);
  });

  it.each([true, false])('with the account door %j, Agency links nowhere', (accountDoor) => {
    const agency = pricingView({ kind: 'signed_out' }, 'month', NOW, {
      ...OFF,
      accountDoor,
    }).plans.find((p) => p.tier === 'agency')!;
    expect(agency.action.kind).toBe('waiting');
    expect(targets(agency.action)).toEqual([]);
  });

  it('offers the Agency Plus form only when its route answers', () => {
    const view = (f: typeof OFF) => pricingView({ kind: 'signed_out' }, 'month', NOW, f);
    expect(view(OFF).agencyPlus.form).toBe(false);
    expect(view(ON).agencyPlus.form).toBe(true);
    expect(view({ ...ON, checksPublic: false }).agencyPlus.form).toBe(false);
  });

  it('with billing on, the paid paths and their promises are back', () => {
    const view = pricingView({ kind: 'signed_out' }, 'month', NOW, ON);
    const agency = view.plans.find((p) => p.tier === 'agency')!;
    expect(targets(agency.action)[0]).toMatch(/^\/agency-trial/);
    expect(allText(view)).toMatch(/days before/);
  });
});
