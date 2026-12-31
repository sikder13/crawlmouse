/**
 * Pricing and the sprint's switches: a sentence or a row that names a sprint feature is on the page
 * only while that feature is on for everyone (`sprintPublic`). With every switch off, or at `preview`,
 * the view is the one recorded before the rows were written.
 */
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PricingScreen } from '../../../components/v2/screens/pricing/PricingScreen';
import { capabilitySweep } from '../../../__tests__/helpers/capability-sweep';
import { ALL_SHOWN, type Features } from '../features';
import { sprintPublic } from '../sprint-flags';
import { NO_SPRINT, type SprintPublic } from '../sprint-public';
import { AGENCY_HISTORY_MONTHS, PRO_HISTORY_DAYS, WATCHED_PAGES_MAX } from '../watch-limits';
import { pricingView, type PricingView } from './pricing';

const NOW = new Date('2026-11-12T12:00:00Z');
const FLAGS = { accountDoor: true, checksPublic: true, billing: true, agencySales: true };
const OUT = { kind: 'signed_out' } as const;
/** Production's V2_HIDE_FEATURES: what is not ready is marked. */
const MARKED: Features = {
  ...ALL_SHOWN,
  coming: ['ai_letter', 'nojs', 'rendering', 'agency_white_label', 'agency_domain'],
};
const ALL_ON = Object.fromEntries(
  Object.keys(NO_SPRINT).map((k) => [k, true]),
) as unknown as SprintPublic;

const view = (on: SprintPublic, features: Features = MARKED) =>
  pricingView(OUT, 'month', NOW, { ...FLAGS, directBuy: on.directBuy }, features, on);
const card = (v: PricingView, tier: 'pro' | 'agency') => v.plans.find((p) => p.tier === tier)!;
const rows = (v: PricingView, tier: 'pro' | 'agency') =>
  Object.fromEntries(card(v, tier).rows.map((r) => [r.label, r.text]));
const compared = (v: PricingView, group: string) =>
  Object.fromEntries(
    v.compare.groups
      .find((g) => g.name === group)!
      .rows.map((r) => [r.label.text, [r.cells.free, r.cells.pro, r.cells.agency]]),
  );

const SWITCHES = [
  'V2_MONITORING_ENGINE',
  'V2_MONITORING_UI',
  'V2_INCIDENT_ALERTS',
  'V2_WEBHOOKS_AND_DEPLOY_HOOKS',
  'V2_AGENCY_TODAY',
  'V2_PROOF_REPORTS_V1',
  'V2_DIRECT_BUY',
  'V2_YEARLY_RENEWAL_EMAIL',
];

afterEach(() => vi.unstubAllEnvs());

describe('Pricing with every sprint switch off', () => {
  it.each(['month', 'year'] as const)('%s: the view is the recorded one', (interval) => {
    expect(pricingView({ kind: 'signed_out' }, interval, NOW, FLAGS)).toMatchSnapshot();
  });

  it.each([undefined, '', '0', 'preview'])('each switch at %j changes nothing', (value) => {
    for (const name of SWITCHES) vi.stubEnv(name, value);
    for (const interval of ['month', 'year'] as const) {
      for (const features of [ALL_SHOWN, MARKED]) {
        const now = pricingView(OUT, interval, NOW, FLAGS, features, sprintPublic());
        expect(now).toEqual(pricingView(OUT, interval, NOW, FLAGS, features));
      }
    }
  });
});

describe('Pricing with every sprint feature on for everyone', () => {
  const v = view(ALL_ON);

  it('says what Pro and Agency add', () => {
    expect(v.lead[1]!.text).toBe(
      'Pro and Agency add what one audit cannot do: watching the site every day, telling the right person the same day something breaks, and every fix the audit finds.',
    );
  });

  it('Pro’s rows', () => {
    const before = rows(view(NO_SPRINT), 'pro');
    expect(rows(v, 'pro')).toEqual({
      ...before,
      weekly: 'Full re-check every week',
      watched: `Watched daily; robots.txt read every hour; up to ${WATCHED_PAGES_MAX} watched pages a site`,
      alerts:
        'One message per problem, with the likely cause and the next step; by email, Slack or webhook',
      timeline: `Every change on a Timeline, ${PRO_HISTORY_DAYS} days back`,
      export: 'PDF, CSV and JSON; a proof report for each site',
      staging: 'Audit staging before you deploy; a deploy hook checks each release',
    });
  });

  it('Agency’s rows, with what is not ready marked and last', () => {
    const agency = card(v, 'agency');
    expect(agency.description).toMatchObject({
      text: 'Agencies watching every client site from one board.',
      coming: false,
    });
    expect(rows(v, 'agency')).toEqual({
      ...rows(view(NO_SPRINT), 'agency'),
      today: 'A Today board: which clients need you this morning',
      routing: 'Each client’s alerts go to that client’s own channel or contact',
      proof: `A proof report for each client; ${AGENCY_HISTORY_MONTHS} months of history`,
    });
    expect(agency.rows.map((r) => r.label).slice(1, 4)).toEqual(['today', 'routing', 'proof']);
    const last = agency.rows.slice(-3);
    expect(last.map((r) => r.label)).toEqual(['your brand', 'one-pagers', 'scheduled']);
    expect(last.every((r) => r.coming)).toBe(true);
    // Renders are marked by the switch as well; nothing the sprint adds is.
    for (const label of ['25 sites', 'today', 'routing', 'proof', 'everything'])
      expect(agency.rows.find((r) => r.label === label)!.coming, label).toBe(false);
  });

  it('the feature table’s rows', () => {
    const added = (group: string) => {
      const was = compared(view(NO_SPRINT), group);
      return Object.fromEntries(
        Object.entries(compared(v, group)).filter(([text]) => !(text in was)),
      );
    };
    expect(added('Sites and checks')).toEqual({
      'Watched daily': [null, true, true],
      'robots.txt read every hour': [null, true, true],
      'Watched pages': [
        null,
        `up to ${WATCHED_PAGES_MAX} a site`,
        `up to ${WATCHED_PAGES_MAX} a site`,
      ],
      'Timeline history': [null, `${PRO_HISTORY_DAYS} days`, `${AGENCY_HISTORY_MONTHS} months`],
      'Deploy hook': [null, true, true],
    });
    expect(added('Alerts and reports')).toEqual({
      'Incidents: one message per problem, with a recovery message': [null, true, true],
      'Outgoing webhook': [null, true, true],
      'Proof report': [null, true, true],
      'Today board across clients': [null, null, true],
      'Alerts routed per client': [null, null, true],
    });
  });

  it('the two questions, the refund one ending with its link', () => {
    const html = renderToStaticMarkup(<PricingScreen view={v} />);
    const asked = [...new JSDOM(html).window.document.querySelectorAll('details')].slice(-2);
    expect(asked.map((d) => d.querySelector('summary')!.textContent)).toEqual([
      'What does watched mean?',
      'Can I get a refund?',
    ]);
    expect(asked[0]!.querySelector('p')!.textContent).toBe(
      'Every paid site is looked at once a day and its robots.txt is read every hour. A full re-check runs weekly. When something changes you get one message that says what changed, where, the likely cause and what to do.',
    );
    expect(asked[1]!.querySelector('p')!.textContent).toBe(
      'You can cancel any day and keep your plan until the end of the period you paid for. We don’t refund unused time, except where the law requires it. How refunds and cancelling work',
    );
    expect(asked[1]!.querySelector('a')!.getAttribute('href')).toBe('/refunds');
  });

  it.each([
    ['nothing marked', ALL_SHOWN],
    ['production’s marks', MARKED],
  ])('names each capability with its tag and its mark: %s', (_name, features) => {
    const html = renderToStaticMarkup(<PricingScreen view={view(ALL_ON, features)} />);
    const r = capabilitySweep(html, features);
    expect([r.unknown, r.unmarked, r.overMarked, r.loose]).toEqual([[], [], [], []]);
  });
});

describe('Pricing with some of the sprint on', () => {
  it('monitoring on and Today off: the watching rows alone', () => {
    vi.stubEnv('V2_MONITORING_ENGINE', '1');
    vi.stubEnv('V2_MONITORING_UI', '1');
    vi.stubEnv('V2_AGENCY_TODAY', 'preview');
    const off = view(NO_SPRINT);
    const v = view(sprintPublic());
    const added = Object.keys(rows(v, 'pro')).filter((k) => !(k in rows(off, 'pro')));
    expect(added).toEqual(['watched', 'timeline']);
    // The channels stay on the weekly row while no alerts row says them.
    expect(rows(v, 'pro').weekly).toBe('Re-checked weekly; alerts by email and Slack');
    expect(card(v, 'agency')).toEqual(card(off, 'agency'));
    expect(v.lead).toEqual(off.lead);
    expect(v.faq).toEqual(off.faq);
    expect(compared(v, 'Alerts and reports')).toEqual(compared(off, 'Alerts and reports'));
    expect(compared(v, 'Sites and checks')).not.toHaveProperty('Deploy hook');
  });

  it('the alerts row waits for webhooks and for Slack, which it names', () => {
    const some = { ...NO_SPRINT, incidents: true };
    expect(rows(view(some), 'pro')).toEqual(rows(view(NO_SPRINT), 'pro'));
    const both = { ...some, webhooks: true };
    expect(rows(view(both), 'pro')).toHaveProperty('alerts');
    for (const features of [
      { ...ALL_SHOWN, slack: false },
      { ...ALL_SHOWN, coming: ['slack'] },
    ] as Features[]) {
      const pro = rows(view(both, features), 'pro');
      expect(pro).not.toHaveProperty('alerts');
      expect(pro.weekly).toBe('Re-checked weekly; alerts by email');
    }
  });

  const START = 'a sign-in link, a note when a check finds a change';
  const TRIAL = 'one reminder three days before the 14 days end';
  const STRIPE = 'If you pay, Stripe sends the receipts.';
  it.each([
    [false, false, `Three kinds and no others: ${START}, and ${TRIAL}. ${STRIPE}`],
    [
      true,
      false,
      `Only these, and no others unless you ask for one: ${START}, ${TRIAL}, a message when a problem starts, a message when it is fixed, and weekly summaries. ${STRIPE}`,
    ],
    [
      false,
      true,
      `Only these, and no others unless you ask for one: ${START}, ${TRIAL}, weekly summaries, and one reminder 30 days before a yearly plan renews. ${STRIPE}`,
    ],
    [
      true,
      true,
      `Only these, and no others unless you ask for one: ${START}, ${TRIAL}, a message when a problem starts, a message when it is fixed, weekly summaries, and one reminder 30 days before a yearly plan renews. ${STRIPE}`,
    ],
  ])(
    'the emails answer with incidents %j and the yearly reminder %j',
    (incidents, renewal, text) => {
      const v = view({ ...NO_SPRINT, incidents, renewalEmail: renewal });
      const asked = v.faq.items.find((i) => i.q === 'Which emails will I get?')!;
      expect(asked.a.text).toBe(text);
      expect(v.faq.items).toHaveLength(view(NO_SPRINT).faq.items.length);
    },
  );

  it('the refund answer is not on a page that does not sell', () => {
    const closed = { ...FLAGS, billing: false, directBuy: true };
    const v = pricingView(OUT, 'month', NOW, closed, ALL_SHOWN, ALL_ON);
    expect(v.faq.items.map((i) => i.q)).not.toContain('Can I get a refund?');
  });
});
