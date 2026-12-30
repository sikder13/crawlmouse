/**
 * For agencies and the sprint's switches: a sentence or a row that names a sprint feature is on the
 * page only while that feature is on for everyone (`sprintPublic`). With every switch off, or at
 * `preview`, the view is the one recorded before the rows were written.
 */
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgenciesScreen } from '../../../components/v2/screens/agencies/AgenciesScreen';
import { capabilitySweep } from '../../../__tests__/helpers/capability-sweep';
import { EXTRA_SEAT, EXTRA_SITE, usd } from '../../billing/prices';
import { GATES } from '../../entitlement-v2';
import { TODAY_CLIENTS } from '../../fixtures/v2/today';
import { ALL_SHOWN, type Features } from '../features';
import { sprintPublic } from '../sprint-flags';
import { NO_SPRINT, type SprintPublic } from '../sprint-public';
import { AGENCY_HISTORY_MONTHS, PRO_HISTORY_DAYS } from '../watch-limits';
import { numberWord } from '../words';
import { agenciesView, type AgenciesView } from './agencies';

const FLAGS = { billing: true, agencySales: true, accountDoor: true };
/** Production's V2_HIDE_FEATURES: what is not ready is marked. */
const MARKED: Features = {
  ...ALL_SHOWN,
  coming: ['ai_letter', 'nojs', 'rendering', 'agency_white_label', 'agency_domain'],
};
const ALL_ON = Object.fromEntries(
  Object.keys(NO_SPRINT).map((k) => [k, true]),
) as unknown as SprintPublic;

const view = (on: SprintPublic, features: Features = MARKED) => agenciesView(FLAGS, features, on);
const table = (v: AgenciesView) =>
  v.compare.rows.map((r) => [r.label.text, r.pro, r.agency, r.label.coming]);
const page = (v: AgenciesView) =>
  new JSDOM(renderToStaticMarkup(<AgenciesScreen data={v} audit="live" />)).window.document;
/** The page's second-level headings, in order, without a mark's words. */
const sections = (v: AgenciesView) =>
  [...page(v).querySelectorAll('main h2')].map((h) => h.textContent!.replace(/ Coming soon$/, ''));

afterEach(() => vi.unstubAllEnvs());

describe('For agencies with every sprint switch off', () => {
  it('the view is the recorded one', () => {
    expect(agenciesView(FLAGS)).toMatchSnapshot();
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
    ])
      vi.stubEnv(name, value);
    for (const features of [ALL_SHOWN, MARKED])
      expect(agenciesView(FLAGS, features, sprintPublic())).toEqual(agenciesView(FLAGS, features));
  });
});

describe('For agencies with every sprint feature on for everyone', () => {
  const v = view(ALL_ON);

  it('keeps the headline, the first paragraph and the description, and says what Agency does', () => {
    const off = view(NO_SPRINT);
    expect([v.h1, v.hero[0], v.title, v.description]).toEqual([
      off.h1,
      off.hero[0],
      off.title,
      off.description,
    ]);
    expect(v.hero[1]).toMatchObject({
      text: 'Win the work, add the site, and Agency watches it every day. You hear first when a client’s site breaks, each client’s alerts go to that client’s own channel, and every month there is a proof report to show them.',
      coming: false,
    });
  });

  it('shows the Today board first, and the one-pager last with its mark', () => {
    expect(v.today).toMatchObject({
      title: { text: 'Which clients need you this morning', coming: false },
      sub: {
        text: 'One board for every client site. The ones that changed are on top, with what changed, since when, and who was told.',
      },
      label: 'Preview · Summit Digital, a sample agency',
    });
    expect(v.today!.rows).toHaveLength(TODAY_CLIENTS.length);
    expect(v.today!.rows[0]).toMatchObject({
      host: 'example-outfitter.com',
      result: { label: 'Changed' },
      told: 'You, by Slack. Client not told.',
    });
    expect(sections(v)).toEqual([
      'Which clients need you this morning',
      'Agency against Pro',
      'How agencies use it',
      'What it costs against doing it by hand',
      'The prospect one-pager, as the client receives it',
    ]);
    expect(v.onePager.coming).toBe(true);
    // The example's rows offer nothing to press: their pages are an account's own.
    expect(page(v).querySelectorAll('[data-v2-agc-today] :is(a, button)')).toHaveLength(0);
  });

  it('the comparison, in order, with what is not ready marked and last', () => {
    const { pro, agency } = GATES;
    expect(table(v)).toEqual([
      [
        'Sites',
        String(pro.sites),
        `${agency.sites}, to ${agency.maxSites} at ${usd(EXTRA_SITE)} a site`,
        false,
      ],
      ['Seats', String(pro.seats), `${agency.seats}, more at ${usd(EXTRA_SEAT)} a seat`, false],
      [
        'Competitors per site',
        String(pro.competitorsPerSite),
        String(agency.competitorsPerSite),
        false,
      ],
      ['Today board across clients', '—', 'every client on one screen', false],
      [
        'Alerts routed per client',
        '—',
        'own Slack channel, webhook or contact for each client',
        false,
      ],
      ['Timeline history', `${PRO_HISTORY_DAYS} days`, `${AGENCY_HISTORY_MONTHS} months`, false],
      ['Proof report', 'per site', 'per client', false],
      ['Seats limited to chosen clients', '—', 'yes', false],
      ['Reports on your domain, your logo', '—', 'CNAME, verified in Settings', true],
      ['Emails from your address', '—', 'SPF, DKIM and DMARC, verified in Settings', true],
      ['Prospect one-pagers', '—', 'from any audit you run', true],
      ['Scheduled client reports, sent for you', '—', 'on a schedule you set', true],
    ]);
  });

  it('the three steps and the cost, none of them marked', () => {
    expect(v.uses.steps.map((s) => [s.text, s.coming])).toEqual([
      [
        'Audit a prospect’s site, free, before the first call. Share the report link with them.',
        false,
      ],
      [
        'Won the work? Add the site. It is watched every day, its robots.txt is read every hour, and its alerts go to that client’s channel.',
        false,
      ],
      [
        'When something breaks, you hear first, with the likely cause and the next step. When it is fixed, the proof report shows the client what was caught and how long it lasted.',
        false,
      ],
    ]);
    expect(v.cost.lines[1]).toMatchObject({
      text: `Each is watched daily and re-checked in full every week. There is no per-report fee and no per-seat fee up to ${numberWord(GATES.agency.seats)}.`,
      coming: false,
    });
  });

  it.each([
    ['nothing marked', ALL_SHOWN],
    ['production’s marks', MARKED],
  ])('names each capability with its tag and its mark: %s', (_name, features) => {
    const sweep = (on: SprintPublic) =>
      capabilitySweep(page(view(on, features)).documentElement.outerHTML, features);
    const r = sweep(ALL_ON);
    // The one-pager's own example text (a fix's title, its footer) is loose with the switches off too.
    const before = sweep(NO_SPRINT).loose;
    expect([r.unknown, r.unmarked, r.overMarked]).toEqual([[], [], []]);
    expect(r.loose.filter((l) => !before.includes(l))).toEqual([]);
  });
});

describe('For agencies with some of the sprint on', () => {
  it('the page reads the switches: at 1 its board is shown, at `preview` it is not', async () => {
    for (const [value, shown] of [
      ['1', true],
      ['preview', false],
    ] as const) {
      vi.stubEnv('V2_AGENCY_TODAY', value);
      vi.resetModules();
      const { default: AgenciesPage } = await import('../../../app/agencies/page');
      const html = renderToStaticMarkup(AgenciesPage());
      expect(html.includes('Which clients need you this morning'), value).toBe(shown);
      expect(html.includes('Client matrix'), value).toBe(!shown);
    }
  });

  it('monitoring on and Today off: the Timeline’s row and the daily watch alone', () => {
    vi.stubEnv('V2_MONITORING_ENGINE', '1');
    vi.stubEnv('V2_MONITORING_UI', '1');
    vi.stubEnv('V2_AGENCY_TODAY', 'preview');
    const off = view(NO_SPRINT);
    const v = view(sprintPublic());
    expect(v).not.toHaveProperty('today');
    expect(sections(v)).toEqual(sections(off));
    expect(table(v).filter(([text]) => text !== 'Timeline history')).toEqual(table(off));
    expect(table(v)).toHaveLength(table(off).length + 1);
    expect([v.hero, v.uses]).toEqual([off.hero, off.uses]);
    expect(v.cost.lines[1]!.text).toMatch(/^Each is watched daily/);
  });

  it('Today on without incidents or webhooks: the board, and no routing', () => {
    const v = view({ ...NO_SPRINT, today: true });
    const rows = v.compare.rows.map((r) => r.key);
    expect(rows).toContain('today');
    for (const key of ['matrix', 'routing', 'timeline', 'proof']) expect(rows).not.toContain(key);
    expect(v.hero).toEqual(view(NO_SPRINT).hero);
    // The row names a webhook: routing alone is not enough.
    const routed = view({ ...NO_SPRINT, today: true, incidents: true, clientRouting: true });
    expect(routed.compare.rows.map((r) => r.key)).not.toContain('routing');
  });
});
