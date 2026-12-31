/**
 * Home and the sprint's switches: a sentence or a line that names a sprint feature is on the page
 * only while that feature is on for everyone (`sprintPublic`). With every switch off, or at `preview`,
 * the plan cards and the page's words are the ones recorded before the sentences were written.
 */
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { homePage, type HomePageData } from '../../../components/v2/screens/home/home-page';
import { HomeScreen } from '../../../components/v2/screens/home/HomeScreen';
import { GATES } from '../../entitlement-v2';
import { ALL_SHOWN, type Features } from '../features';
import { sprintPublic } from '../sprint-flags';
import { NO_SPRINT, type SprintPublic } from '../sprint-public';
import { capitalise, numberWord } from '../words';
import { productView } from './product';

vi.mock('server-only', () => ({}));
vi.mock('@/components/analytics/TrackView', () => ({ TrackView: () => null }));
vi.mock('@/components/analytics/ReferralCapture', () => ({ ReferralCapture: () => null }));

const DOORS = { signupHref: '/signup', agencyHref: '/agency-trial', billingOpen: true };
/** Production's V2_HIDE_FEATURES: what is not ready is marked. */
const MARKED: Features = {
  ...ALL_SHOWN,
  coming: ['ai_letter', 'nojs', 'rendering', 'agency_white_label', 'agency_domain'],
};
const ALL_ON = Object.fromEntries(
  Object.keys(NO_SPRINT).map((k) => [k, true]),
) as unknown as SprintPublic;

const page = (data: HomePageData) =>
  new JSDOM(renderToStaticMarkup(<HomeScreen {...data} start />)).window.document;
/** Every piece of text in the page's main, in order. */
const words = (data: HomePageData) => {
  const doc = page(data);
  const walker = doc.createTreeWalker(doc.querySelector('main')!, 4 /* NodeFilter.SHOW_TEXT */);
  const out: string[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n.textContent!);
  return out;
};
const view = (on: SprintPublic, features: Features = MARKED) => homePage(features, DOORS, on);
const card = (data: HomePageData, name: 'Free' | 'Pro' | 'Agency') =>
  data.plans.find((p) => p.name === name)!;
const lines = (data: HomePageData, name: 'Pro' | 'Agency') =>
  card(data, name).lines.map((l) => l.text);

const PRO = GATES.pro;
const AGENCY = GATES.agency;
const FIVE = capitalise(numberWord(PRO.sites));

afterEach(() => vi.unstubAllEnvs());

describe('Home with every sprint switch off', () => {
  it('the plan cards and the page’s words are the recorded ones', () => {
    const data = homePage(ALL_SHOWN, DOORS);
    expect(data.plans).toMatchSnapshot();
    expect(words(data)).toMatchSnapshot();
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
      expect(homePage(features, DOORS, sprintPublic())).toEqual(homePage(features, DOORS));
  });
});

describe('Home with every sprint feature on for everyone', () => {
  const data = view(ALL_ON);
  const off = view(NO_SPRINT);

  it('step five, under the same heading', () => {
    const text = words(data);
    const at = text.indexOf('Hear about the next break. Only that.');
    expect(text[at + 1]).toBe(
      'Watched every day on Pro, with robots.txt read every hour. One message per problem, with the likely cause and the next step.',
    );
    expect(text.join(' ')).not.toContain('Weekly on Pro');
  });

  it('step five’s example: Product’s alert, word for word, and how the site is watched', () => {
    const alert = productView(
      { billing: true, agencySales: true, accountDoor: true, checksPublic: true },
      MARKED,
      ALL_ON,
    ).watch.email;
    const section = (d: HomePageData) =>
      [...page(d).querySelectorAll('section')].find((s) =>
        s.querySelector('h2')?.textContent?.startsWith('Hear about the next break'),
      )!;
    const now = section(data);
    expect([...now.querySelectorAll('dl > div')].map((r) => r.textContent)).toEqual(
      alert.parts!.map((p) => p.label + p.text),
    );
    expect(now.textContent).toContain(`From alerts@crawlmouse.com · ${alert.from}`);
    expect(now.textContent).toContain(alert.subject);
    expect(now.textContent).toContain('Watcheddaily, robots.txt hourly');
    expect(now.textContent).not.toMatch(/Next check|weekly/);
    const before = section(off);
    expect(before.querySelector('dl')).toBeNull();
    expect(before.textContent).toMatch(/Next checkFri \d\d:00 EDT · weekly/);
  });

  it('Pro’s card', () => {
    expect(card(data, 'Pro').body).toBe(`${FIVE} sites watched every day, every fix, every proof.`);
    const was = lines(off, 'Pro');
    const at = was.indexOf('weekly re-check and alerts');
    expect(at).toBe(1);
    expect(lines(data, 'Pro')).toEqual([
      was[0],
      'watched daily, robots.txt hourly',
      'one alert per problem, by email, Slack or webhook',
      'weekly full re-check',
      ...was.slice(2),
    ]);
  });

  it('Agency’s card, its own logo and domain last and marked', () => {
    expect(card(data, 'Agency').body).toBe(
      `${AGENCY.sites} client sites and ${numberWord(AGENCY.seats)} seats, on one board.`,
    );
    expect(card(data, 'Agency').lines).toEqual([
      { text: `${AGENCY.sites} client sites · ${AGENCY.seats} seats`, soon: false },
      { text: 'a Today board for every client', soon: false },
      { text: 'each client’s alerts to their own channel', soon: false },
      { text: 'your logo and domain', soon: true },
    ]);
  });

  it('changes nothing else: the example, the story, Free’s card, the prices and the buttons', () => {
    const { watched, watching, plans, ...rest } = data;
    expect(watched).toBeDefined();
    expect(watching).toBeDefined();
    const { plans: before, ...others } = off;
    expect(rest).toEqual(others);
    const kept = (ps: HomePageData['plans']) => ps.map((p) => ({ ...p, body: '', lines: [] }));
    expect(kept(plans)).toEqual(kept(before));
    expect(card(data, 'Free')).toEqual(card(off, 'Free'));
    const headings = (d: HomePageData) =>
      [...page(d).querySelectorAll('h1, h2')].map((h) => h.textContent);
    expect(headings(data)).toEqual(headings(off));
  });
});

describe('Home with some of the sprint on', () => {
  it('monitoring on and incidents off: Pro is watched daily, and step five is as it was', () => {
    vi.stubEnv('V2_MONITORING_ENGINE', '1');
    vi.stubEnv('V2_MONITORING_UI', '1');
    vi.stubEnv('V2_INCIDENT_ALERTS', 'preview');
    const off = view(NO_SPRINT);
    const data = view(sprintPublic());
    expect(data).not.toHaveProperty('watched');
    expect(data).not.toHaveProperty('watching');
    expect(card(data, 'Pro').body).toContain('watched every day');
    // The weekly line keeps the alerts while no line of their own says them.
    expect(lines(data, 'Pro').slice(1, 3)).toEqual([
      'watched daily, robots.txt hourly',
      'weekly re-check and alerts',
    ]);
    expect(card(data, 'Agency')).toEqual(card(off, 'Agency'));
  });

  it('the alert line waits for webhooks and for Slack, which it names', () => {
    const both = { ...NO_SPRINT, incidents: true, webhooks: true };
    const line = 'one alert per problem, by email, Slack or webhook';
    expect(lines(view(both), 'Pro')).toContain(line);
    expect(lines(view({ ...both, webhooks: false }), 'Pro')).not.toContain(line);
    for (const features of [
      { ...ALL_SHOWN, slack: false },
      { ...ALL_SHOWN, coming: ['slack'] },
    ] as Features[]) {
      expect(lines(view(both, features), 'Pro')).not.toContain(line);
      expect(lines(view(both, features), 'Pro')).toContain('weekly re-check and alerts');
    }
  });

  it('the Today board without routing: the competitors’ line stays', () => {
    const got = lines(view({ ...NO_SPRINT, today: true }), 'Agency');
    expect(got.slice(1)).toEqual([
      `${AGENCY.competitorsPerSite} competitors per site`,
      'a Today board for every client',
      'your logo and domain',
    ]);
  });

  it('the live page reads the switches: at 1 it says so, at `preview` it does not', async () => {
    for (const [value, shown] of [
      ['1', true],
      ['preview', false],
    ] as const) {
      vi.stubEnv('V2_AGENCY_TODAY', value);
      vi.resetModules();
      const { LiveHome } = await import('../../../components/v2/screens/home/LiveHome');
      const html = renderToStaticMarkup(<LiveHome />);
      expect(html.includes('a Today board for every client'), value).toBe(shown);
    }
  });
});
