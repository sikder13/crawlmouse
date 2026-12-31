/**
 * Product and the sprint's switches: a sentence or a row that names a sprint feature is on the page
 * only while that feature is on for everyone (`sprintPublic`). With every switch off, or at `preview`,
 * the view and the page's words are the ones recorded before the sentences were written.
 */
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { capabilitySweep } from '../../../__tests__/helpers/capability-sweep';
import { ProductScreen } from '../../../components/v2/screens/product/ProductScreen';
import { AGENCY_MONTHLY, usd } from '../../billing/prices';
import { GATES } from '../../entitlement-v2';
import { ALL_SHOWN, type Features } from '../features';
import { FIVE_PARTS_COPY } from '../monitor/five-parts';
import { sprintPublic } from '../sprint-flags';
import { NO_SPRINT, type SprintPublic } from '../sprint-public';
import { AGENCY_HISTORY_MONTHS, PRO_HISTORY_DAYS, WATCHED_PAGES_MAX } from '../watch-limits';
import { numberWord } from '../words';
import { pricingView } from './pricing';
import { productView, type ProductView } from './product';

vi.mock('server-only', () => ({}));
// The page's fonts come from next/font/google, which only Next's compiler loads.
vi.mock('@/lib/marketing-fonts', () => ({ MARKETING_FONT_VARIABLES: '' }));

const FLAGS = { billing: true, agencySales: true, accountDoor: true, checksPublic: true };
/** Production's V2_HIDE_FEATURES: what is not ready is marked. */
const MARKED: Features = {
  ...ALL_SHOWN,
  coming: ['ai_letter', 'nojs', 'rendering', 'agency_white_label', 'agency_domain'],
};
const ALL_ON = Object.fromEntries(
  Object.keys(NO_SPRINT).map((k) => [k, true]),
) as unknown as SprintPublic;

const view = (on: SprintPublic, features: Features = MARKED) => productView(FLAGS, features, on);
const page = (v: ProductView) =>
  new JSDOM(renderToStaticMarkup(<ProductScreen data={v} audit="live" />)).window.document;
/** Every piece of text in the page's main, in order. */
const words = (v: ProductView) => {
  const doc = page(v);
  const walker = doc.createTreeWalker(doc.querySelector('main')!, 4 /* NodeFilter.SHOW_TEXT */);
  const out: string[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n.textContent!);
  return out;
};
const table = (v: ProductView) =>
  Object.fromEntries(v.plans.rows.map((r) => [r.label, r.cells.map((c) => c.text)]));
/** The plan table's rows that `v` has and the page without the sprint has not. */
const added = (v: ProductView) => {
  const off = table(view(NO_SPRINT));
  return Object.fromEntries(Object.entries(table(v)).filter(([label]) => !(label in off)));
};

afterEach(() => vi.unstubAllEnvs());

describe('Product with every sprint switch off', () => {
  it('the view and the page’s words are the recorded ones', () => {
    const v = productView(FLAGS);
    expect(v).toMatchSnapshot();
    expect(words(v)).toMatchSnapshot();
  });

  it.each([undefined, '', '0', 'preview'])('each switch at %j changes nothing', (value) => {
    for (const name of [
      'V2_MONITORING_ENGINE',
      'V2_MONITORING_UI',
      'V2_INCIDENT_ALERTS',
      'V2_WEBHOOKS_AND_DEPLOY_HOOKS',
      'V2_AGENCY_TODAY',
      'V2_PROOF_REPORTS_V1',
      'V2_DIRECT_BUY',
      'V2_YEARLY_RENEWAL_EMAIL',
    ])
      vi.stubEnv(name, value);
    for (const features of [ALL_SHOWN, MARKED])
      expect(productView(FLAGS, features, sprintPublic())).toEqual(productView(FLAGS, features));
  });
});

describe('Product with every sprint feature on for everyone', () => {
  const v = view(ALL_ON);
  const doc = page(v);

  it('says how a site is watched, under the same heading', () => {
    const section = doc.getElementById('watched')!;
    expect(section.querySelector('h2')!.textContent).toBe('Hear about the next break. Only that.');
    expect(section.textContent).toContain(
      'Every paid site is looked at once a day, and its robots.txt is read every hour. Changes with the same cause become one incident and one message: what changed, where, the likely cause and one next step. When it ends, you get one message saying so.',
    );
    expect(section.textContent).not.toContain('Pick the day and hour');
  });

  it('keeps the first two promises, and rewrites the third and the fourth', () => {
    expect(v.promises.slice(0, 2)).toEqual(view(NO_SPRINT).promises.slice(0, 2));
    expect(v.promises.slice(2)).toEqual([
      {
        head: 'A day we could not check is shown as not checked, never as unchanged.',
        text: view(NO_SPRINT).promises[2]!.text,
        mark: null,
      },
      {
        head: 'Every urgent alert is confirmed first.',
        text: 'The site is read again two minutes later before we write, so one bad minute on your server is not an alert.',
        mark: null,
      },
    ]);
  });

  it('words the same example alert in five parts', () => {
    const off = view(NO_SPRINT).watch.email;
    const { parts, ...rest } = v.watch.email;
    // The hourly read after the change on Thu at 19:40, and the confirming read two minutes later.
    expect(rest).toEqual({ ...off, from: 'Thu 20:39 EDT' });
    expect(off.from).toBe('Fri 06:03 EDT');
    expect(parts!.map((p) => p.label)).toEqual(Object.values(FIVE_PARTS_COPY.labels));
    expect(parts!.map((p) => p.text)).toEqual([
      'Claude-SearchBot is blocked by robots.txt, which gained three lines on Thu 29 Oct',
      '214 pages of example-outfitter.com',
      'robots.txt now says "Disallow: /" for Claude-SearchBot',
      'Remove the robots.txt rule that disallows Claude-SearchBot',
      'robots.txt, for Claude-SearchBot',
    ]);
    const alert = doc.getElementById('watched')!;
    expect(alert.querySelectorAll('dl > div')).toHaveLength(5);
    expect(alert.textContent).not.toContain('found by the weekly check');
  });

  it('the plan table has each row Pricing’s table gains, with the same cells', () => {
    const both = `up to ${WATCHED_PAGES_MAX} a site`;
    expect(added(v)).toEqual({
      'Watched daily': ['—', 'yes', 'yes'],
      'robots.txt read every hour': ['—', 'yes', 'yes'],
      'Watched pages': ['—', both, both],
      'Timeline history': ['—', `${PRO_HISTORY_DAYS} days`, `${AGENCY_HISTORY_MONTHS} months`],
      'Deploy hook': ['—', 'yes', 'yes'],
      'Incidents: one message per problem, with a recovery message': ['—', 'yes', 'yes'],
      'Outgoing webhook': ['—', 'yes', 'yes'],
      'Proof report': ['—', 'yes', 'yes'],
      'Today board across clients': ['—', '—', 'yes'],
      'Alerts routed per client': ['—', '—', 'yes'],
    });
    const labels = (on: SprintPublic) =>
      pricingView({ kind: 'signed_out' }, 'month', new Date(), FLAGS, MARKED, on)
        .compare.groups.flatMap((g) => g.rows)
        .map((r) => r.label.text);
    const before = new Set(labels(NO_SPRINT));
    expect(Object.keys(added(v))).toEqual(labels(ALL_ON).filter((l) => !before.has(l)));
    // The rows that were there are as they were, but for the alerts' channels.
    expect(table(v)).toMatchObject({
      ...table(view(NO_SPRINT)),
      Alerts: ['email, first site', 'email · Slack · webhook', 'email · Slack · webhook'],
    });
  });

  it('the comparison says one message per problem and one when it is fixed', () => {
    const row = (d: Document) =>
      [...d.querySelectorAll('#how tbody tr')]
        .map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent))
        .find(([label]) => label === 'Watching')!;
    const before = row(page(view(NO_SPRINT)));
    expect(before[3]).toBe('On a schedule; one alert per site per change');
    expect(row(doc)).toEqual([
      ...before.slice(0, 3),
      'On a schedule; one message per problem, however many pages it touches, and one more when it is fixed',
    ]);
  });

  it('the agency strip, whose own-domain line keeps its mark', () => {
    const { sites, seats } = GATES.agency;
    expect(v.agency!.lead).toBe(
      `${sites} client sites and ${numberWord(seats)} seats for ${usd(AGENCY_MONTHLY)} a month. See which client needs you this morning, with a weekly report and a proof report for each client.`,
    );
    expect(v.agency!.brandMark).toBe('Coming soon');
  });

  it('changes nothing else on the page, its title and description included', () => {
    const off = view(NO_SPRINT);
    expect({
      ...v,
      watching: undefined,
      watch: off.watch,
      promises: off.promises,
      agency: { ...v.agency, lead: off.agency!.lead },
      plans: { ...v.plans, rows: off.plans.rows },
    }).toEqual(off);
  });

  it.each([
    ['nothing marked', ALL_SHOWN],
    ['production’s marks', MARKED],
  ])('names nothing that is still coming without its mark: %s', (_name, features) => {
    const loose = (on: SprintPublic) =>
      capabilitySweep(page(view(on, features)).documentElement.outerHTML, features).loose;
    const before = loose(NO_SPRINT);
    expect(loose(ALL_ON).filter((l) => !before.includes(l))).toEqual([]);
  });
});

describe('Product with some of the sprint on', () => {
  it('monitoring on and incidents off: the watching rows and the unchecked day alone', () => {
    vi.stubEnv('V2_MONITORING_ENGINE', '1');
    vi.stubEnv('V2_MONITORING_UI', '1');
    vi.stubEnv('V2_INCIDENT_ALERTS', 'preview');
    const off = view(NO_SPRINT);
    const v = view(sprintPublic());
    expect(v.watch).toEqual(off.watch);
    expect(v).not.toHaveProperty('watching');
    expect(v.promises.map((p, i) => p.head === off.promises[i]!.head)).toEqual([
      true,
      true,
      false,
      true,
    ]);
    expect(v.agency).toEqual(off.agency);
    expect(Object.keys(added(v))).toEqual([
      'Watched daily',
      'robots.txt read every hour',
      'Watched pages',
      'Timeline history',
    ]);
  });

  it('the webhook is named in the alerts row with incidents, and while neither it nor Slack is coming', () => {
    const alerts = (on: Partial<SprintPublic>, features: Features = ALL_SHOWN) =>
      view({ ...NO_SPRINT, ...on }, features).plans.rows.find((r) => r.label === 'Alerts')!.cells;
    const both = { incidents: true, webhooks: true };
    const named = (cells: { text: string }[]) => cells.map((c) => c.text.includes('webhook'));
    expect(named(alerts(both))).toEqual([false, true, true]);
    expect(alerts({ incidents: true })).toEqual(alerts({}));
    expect(alerts({ webhooks: true })).toEqual(alerts({}));
    const slackComing = { ...ALL_SHOWN, coming: ['slack'] } as Features;
    expect(alerts(both, slackComing)).toEqual(alerts({}, slackComing));
    // Pricing's own row says which plans have it.
    const pricing = pricingView({ kind: 'signed_out' }, 'month', new Date(), FLAGS, MARKED, ALL_ON)
      .compare.groups.flatMap((g) => g.rows)
      .find((r) => r.label.text === 'Outgoing webhook')!;
    expect(named(alerts(both))).toEqual(
      (['free', 'pro', 'agency'] as const).map((tier) => pricing.cells[tier] !== null),
    );
  });

  it('incidents without the daily watch: the example keeps its time', () => {
    const { from, parts } = view({ ...NO_SPRINT, incidents: true }).watch.email;
    expect(from).toBe('Fri 06:03 EDT');
    expect(parts).toHaveLength(5);
  });

  it('the agency strip waits for both the Today board and the proof report', () => {
    const { lead } = view(NO_SPRINT).agency!;
    expect(view({ ...NO_SPRINT, today: true }).agency!.lead).toBe(lead);
    expect(view({ ...NO_SPRINT, proofReports: true }).agency!.lead).toBe(lead);
  });

  it('a row on a feature the switch marks coming is marked in each plan that has it', () => {
    const features = { ...ALL_SHOWN, coming: ['staging_deploys'] } as Features;
    const row = view({ ...NO_SPRINT, webhooks: true }, features).plans.rows.find(
      (r) => r.label === 'Deploy hook',
    )!;
    expect(row.cells.map((c) => c.mark)).toEqual([null, 'Coming soon', 'Coming soon']);
  });

  it('the page reads the switches: at 1 it says so, at `preview` it does not', async () => {
    for (const [value, shown] of [
      ['1', true],
      ['preview', false],
    ] as const) {
      vi.stubEnv('V2_MONITORING_ENGINE', '1');
      vi.stubEnv('V2_MONITORING_UI', '1');
      vi.stubEnv('V2_INCIDENT_ALERTS', value);
      vi.resetModules();
      const { default: ProductPage } = await import('../../../app/product/page');
      const html = renderToStaticMarkup(ProductPage());
      expect(html.includes('Every paid site is looked at once a day'), value).toBe(shown);
    }
  });
});
