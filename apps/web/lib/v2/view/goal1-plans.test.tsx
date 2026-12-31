/**
 * Goal 1 rule 2 on the plan cards of Home and on Sign-up's plan table and footer: "a stranger reads
 * only what works that day". Each phrase there that names a switched feature carries a capability
 * key, and `CAPABILITIES[key].risk` (lib/v2/view/agencies.ts) names the switch that hides it, as on
 * Pricing; the page limit follows `pages_2000` through Pricing's own `planPages`. While Agency is
 * not on sale (`billingPublic() && agencySalesOpen()` false), neither page names its trial or card.
 *
 * Sign-up's literal pins are the text at 735ac453 (recompute with `git show 735ac453:<file>`, render,
 * then sha256 of `signupAside(html)`). Home's cards are the approved Home of note 057, every figure on
 * them read from `GATES`, the prices and `TRIAL_DAYS` (`lib/v2/view/home-plans.ts`).
 */
import { createHash } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HomeScreen } from '../../../components/v2/screens/home/HomeScreen';
import { SignupScreen } from '../../../components/v2/screens/signup/SignupScreen';
import signupStyles from '../../../components/v2/screens/signup/Signup.module.css';
import { homePage } from '../../../components/v2/screens/home/home-page';
import type { PlanDoors } from './home-plans';
import { GATES } from '../../entitlement-v2';
import type { RiskFeature } from '../../feature-switch';
import type { Features } from '../features';
import { count } from '../words';

vi.mock('server-only', () => ({}));
vi.mock('@/components/analytics/TrackView', () => ({ TrackView: () => null }));
vi.mock('@/components/analytics/ReferralCapture', () => ({ ReferralCapture: () => null }));
const { RISK_FEATURES } = await import('../../feature-switch');

const EVERY = Object.fromEntries(RISK_FEATURES.map((f) => [f, true])) as Record<RiskFeature, true>;
const hide = (...names: RiskFeature[]): Features => ({
  ...EVERY,
  ...Object.fromEntries(names.map((n) => [n, false])),
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const dom = (html: string) => new JSDOM(html).window.document;
const squish = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

interface CardText {
  name: string;
  tag: string;
  body: string;
  /** The button's words, or the closed card's label; null where the card has neither. */
  action: string | null;
  href: string | null;
  lines: string[];
}

/** Each plan card's name, tag, body, button and lines, read from the rendered markup. */
function cardsOf(html: string): CardText[] {
  return [...dom(html).querySelectorAll('[data-v2-plan]')].map((card) => {
    const link = card.querySelector('a');
    const closed = card.querySelector('[aria-disabled="true"]');
    return {
      name: card.getAttribute('data-v2-plan') ?? '',
      tag: squish(card.children[0]?.children[1]?.textContent),
      body: squish(card.querySelector('p')?.textContent),
      action: link ? squish(link.textContent) : closed ? squish(closed.textContent) : null,
      href: link?.getAttribute('href') ?? null,
      lines: [...card.querySelectorAll('li')].map((li) => squish(li.textContent)),
    };
  });
}

/** The plan section's markup: from its heading's text to the end of the section. */
function planSection(html: string): string {
  const i = html.indexOf('Free to look');
  return html.slice(i, html.indexOf('</section>', i));
}

/** Sign-up's aside: from its kicker to the end of the card. */
function signupAside(html: string): string {
  const i = html.indexOf('What the account is');
  return html.slice(i, html.indexOf('</section>', i));
}

const DOORS: PlanDoors = { signupHref: '/signup', agencyHref: '/agency-trial', billingOpen: true };
const homeHtml = (f: Features = EVERY, doors: Partial<PlanDoors> = {}) =>
  renderToStaticMarkup(<HomeScreen {...homePage(f, { ...DOORS, ...doors })} />);

/** Each plan card's button target, by plan name; null where the card has no button. */
const buttonHrefs = (html: string) =>
  Object.fromEntries(cardsOf(html).map((c) => [c.name, c.href]));
const cards = (f?: Features, doors?: Partial<PlanDoors>) => cardsOf(homeHtml(f, doors));
const card = (name: string, f?: Features, doors?: Partial<PlanDoors>) =>
  cards(f, doors).find((c) => c.name === name)!;
const CLOSED = { agencyHref: null };

const signupHtml = (f?: Features, agencyOpen?: boolean, billingOpen?: boolean) =>
  renderToStaticMarkup(
    <SignupScreen
      checksPublic={false}
      features={f}
      agencyOpen={agencyOpen}
      billingOpen={billingOpen}
    />,
  );
const tableRows = (html: string) =>
  [
    ...dom(html).querySelectorAll('table[aria-label="What your account includes"] td:first-child'),
  ].map((td) => squish(td.textContent));
const foot = (html: string) =>
  squish(dom(html).querySelector(`.${signupStyles.foot}`)?.textContent);

const BILLING_OFF_FOOT =
  'After 14 days the account is Free. Paid plans open shortly. Agencies: 25 sites under your brand (coming soon), $99 a month. The Agency plan opens shortly.';

// ── The words at 735ac453 ──────────────────────────────────────────────────────────────────────

/** Home's cards with nothing hidden and every door open: the approved file's words. */
const SHOWN_HOME: CardText[] = [
  {
    name: 'Free',
    tag: 'no card, ever',
    body: 'One site you care about, re-checked monthly.',
    action: 'Create a free account',
    href: '/signup',
    lines: ['1 site · up to 500 pages', 'monthly re-check', '3 fixes per audit, with packets'],
  },
  {
    name: 'Pro',
    tag: '14 days free, no card',
    body: 'Five sites watched weekly, every fix, every proof.',
    action: 'Start with 14 days of Pro',
    href: '/signup',
    lines: [
      '5 sites · up to 2,000 pages',
      'weekly re-check and alerts',
      'every fix, with packets',
      '1 competitor per site',
      'PDF, CSV and JSON export',
      '2 seats',
      '10 full renders a month',
    ],
  },
  {
    name: 'Agency',
    tag: '14-day trial',
    body: '25 client sites, five seats, reports sent for you.',
    action: 'Start a 14-day trial',
    href: '/agency-trial',
    lines: ['25 client sites · 5 seats', '3 competitors per site', 'your logo and domain coming'],
  },
];

const LOCKED_SIGNUP_ROWS = [
  'One site, up to 500 pages, re-checked monthly',
  'An email only if a check finds a change',
  'Three complete fixes per audit, with packets',
  'Every audit, its evidence and link map, kept',
  'Every fix with copy-paste packets',
  'Weekly checks, alerts to Slack, up to 5 sites',
  'One competitor, PDF, CSV and JSON export, staging audits',
];
const LOCKED_SIGNUP_FOOT =
  'After 14 days the account is Free. Pro is $19 a month only if you choose it. Agencies: 25 sites under your brand (coming soon), $99 a month, 14-day trial with a card.';
/** sha256 of `signupAside` of SignupScreen (checks not public) at 735ac453. */
const LOCKED_SIGNUP_ASIDE_SHA = 'f475a71221259c84fc9d7df0e3b9305188f586d7b2e95ccbd40cd39e7e030ec3';

// ── With nothing hidden: the page limit added, every other word as it was ──────────────────────

const SIGNUP_PRO_LIMITS_SHOWN =
  'Weekly checks, alerts to Slack, up to 5 sites of up to 2,000 pages each';

const SHOWN_SIGNUP_ROWS = LOCKED_SIGNUP_ROWS.map((r) =>
  r === 'Weekly checks, alerts to Slack, up to 5 sites' ? SIGNUP_PRO_LIMITS_SHOWN : r,
);

describe('nothing hidden, Agency on sale', () => {
  it('Home: the cards read the approved file’s words, every figure from the plan values', () => {
    expect(cards()).toEqual(SHOWN_HOME);
  });

  it('Sign-up: the table and footer read the words of 735ac453, with Pro’s page limit added', () => {
    expect(tableRows(signupHtml())).toEqual(SHOWN_SIGNUP_ROWS);
    expect(foot(signupHtml())).toBe(LOCKED_SIGNUP_FOOT);
  });

  it('with pages_2000 hidden too, Sign-up is byte for byte 735ac453’s, but for the coming mark on the brand', () => {
    expect(tableRows(signupHtml(hide('pages_2000')))).toEqual(LOCKED_SIGNUP_ROWS);
    expect(foot(signupHtml(hide('pages_2000')))).toBe(LOCKED_SIGNUP_FOOT);
    const aside = signupAside(signupHtml(hide('pages_2000')));
    expect(aside.split(' (coming soon)')).toHaveLength(2);
    expect(sha(aside.replace(' (coming soon)', ''))).toBe(LOCKED_SIGNUP_ASIDE_SHA);
  });
});

/**
 * Per switch: Home's Pro and Agency lines, Sign-up's rows and footer with that switch alone off.
 * A value equal to the nothing-hidden one is a surface that names nothing the switch hides.
 */
const PRO_LINES = SHOWN_HOME[1]!.lines;
const AGENCY_LINES = SHOWN_HOME[2]!.lines;
const drop = (lines: string[], gone: string) => lines.filter((l) => l !== gone);
const PER_SWITCH: Record<
  'competitors' | 'staging_deploys' | 'agency_white_label' | 'agency_domain' | 'rendering',
  { pro: string[]; agency: string[]; rows: string[]; foot: string }
> = {
  competitors: {
    pro: drop(PRO_LINES, '1 competitor per site'),
    agency: drop(AGENCY_LINES, '3 competitors per site'),
    rows: SHOWN_SIGNUP_ROWS.map((r) =>
      r.startsWith('One competitor') ? 'PDF, CSV and JSON export, staging audits' : r,
    ),
    foot: LOCKED_SIGNUP_FOOT,
  },
  staging_deploys: {
    pro: PRO_LINES,
    agency: AGENCY_LINES,
    rows: SHOWN_SIGNUP_ROWS.map((r) =>
      r.startsWith('One competitor') ? 'One competitor, PDF, CSV and JSON export' : r,
    ),
    foot: LOCKED_SIGNUP_FOOT,
  },
  agency_white_label: {
    pro: PRO_LINES,
    agency: drop(AGENCY_LINES, 'your logo and domain coming'),
    rows: SHOWN_SIGNUP_ROWS,
    foot: 'After 14 days the account is Free. Pro is $19 a month only if you choose it. Agencies: 25 sites, $99 a month, 14-day trial with a card.',
  },
  agency_domain: {
    pro: PRO_LINES,
    agency: drop(AGENCY_LINES, 'your logo and domain coming'),
    rows: SHOWN_SIGNUP_ROWS,
    foot: 'After 14 days the account is Free. Pro is $19 a month only if you choose it. Agencies: 25 sites, $99 a month, 14-day trial with a card.',
  },
  rendering: {
    pro: drop(PRO_LINES, '10 full renders a month'),
    agency: AGENCY_LINES,
    rows: SHOWN_SIGNUP_ROWS,
    foot: LOCKED_SIGNUP_FOOT,
  },
};

describe('each switch drops its phrase, and only its phrase', () => {
  it.each(Object.keys(PER_SWITCH) as (keyof typeof PER_SWITCH)[])('%s', (name) => {
    const want = PER_SWITCH[name];
    const f = hide(name);
    expect(card('Pro', f).lines).toEqual(want.pro);
    expect(card('Agency', f).lines).toEqual(want.agency);
    // The rest of each card, and Free, as with nothing hidden.
    const rest = (c: CardText) => ({ ...c, lines: c.name === 'Free' ? c.lines : [] });
    expect(cards(f).map(rest)).toEqual(SHOWN_HOME.map(rest));
    const html = signupHtml(f);
    expect(tableRows(html)).toEqual(want.rows);
    expect(foot(html)).toBe(want.foot);
  });

  it('competitors hidden: neither page names a competitor', () => {
    expect(planSection(homeHtml(hide('competitors')))).not.toMatch(/competitor/i);
    expect(signupAside(signupHtml(hide('competitors')))).not.toMatch(/competitor/i);
  });

  it('staging_deploys hidden: neither page names staging or a preview deploy', () => {
    expect(signupAside(signupHtml())).toMatch(/staging/);
    for (const html of [
      planSection(homeHtml(hide('staging_deploys'))),
      signupAside(signupHtml(hide('staging_deploys'))),
    ]) {
      expect(html).not.toMatch(/staging|preview URL|before you deploy|deploy/i);
    }
  });

  it.each(['agency_white_label', 'agency_domain'] as const)(
    '%s hidden: neither page names a logo, a domain, a brand or white label',
    (name) => {
      expect(planSection(homeHtml(hide(name)))).not.toMatch(/logo|your domain|brand|white.label/i);
      expect(signupAside(signupHtml(hide(name)))).not.toMatch(
        /logo|your domain|brand|white.label/i,
      );
    },
  );

  it.each(['ai_letter', 'nojs', 'sentinel'] as const)(
    '%s hidden: the cards, the table and the footer are as with nothing hidden',
    (name) => {
      expect(cards(hide(name))).toEqual(SHOWN_HOME);
      expect(tableRows(signupHtml(hide(name)))).toEqual(SHOWN_SIGNUP_ROWS);
      expect(foot(signupHtml(hide(name)))).toBe(LOCKED_SIGNUP_FOOT);
    },
  );
});

describe('the page limit follows pages_2000, with the figure from GATES', () => {
  const figure = count(GATES.pro.pagesPerCheck);

  it('shown: Pro states it on Home and Sign-up; Free’s 500 stays', () => {
    expect(card('Pro').lines).toContain(`${GATES.pro.sites} sites · up to ${figure} pages`);
    expect(tableRows(signupHtml())).toContain(
      `Weekly checks, alerts to Slack, up to ${GATES.pro.sites} sites of up to ${figure} pages each`,
    );
    expect(homeHtml()).toContain(`up to ${count(GATES.free.pagesPerCheck)} pages`);
  });

  it('hidden: no "2,000" on either surface, and Free’s limit stays', () => {
    const home = homeHtml(hide('pages_2000'));
    expect(planSection(home)).not.toContain(figure);
    expect(home).toContain(`up to ${count(GATES.free.pagesPerCheck)} pages`);
    const signup = signupAside(signupHtml(hide('pages_2000')));
    expect(signup).not.toContain(figure);
    expect(signup).toContain(`up to ${count(GATES.free.pagesPerCheck)} pages`);
  });

  it('the figure is read from GATES, not typed: a changed gate changes the words', async () => {
    vi.resetModules();
    vi.doMock('../../entitlement-v2', async (importOriginal) => {
      const real = await importOriginal<typeof import('../../entitlement-v2')>();
      return {
        ...real,
        GATES: {
          ...real.GATES,
          pro: { ...real.GATES.pro, pagesPerCheck: 3456 },
          agency: { ...real.GATES.agency, pagesPerCheck: 3456 },
        },
      };
    });
    try {
      const { HomeScreen: Home } = await import('../../../components/v2/screens/home/HomeScreen');
      const { SignupScreen: Signup } =
        await import('../../../components/v2/screens/signup/SignupScreen');
      const { homePage: page } = await import('../../../components/v2/screens/home/home-page');
      const home = planSection(renderToStaticMarkup(<Home {...page(EVERY)} />));
      expect(home.match(/up to 3,456 pages/g)).toHaveLength(1);
      expect(home).not.toContain('2,000');
      const signup = signupAside(renderToStaticMarkup(<Signup checksPublic={false} />));
      expect(signup).toContain('up to 5 sites of up to 3,456 pages each');
      expect(signup).not.toContain('2,000');
    } finally {
      vi.doUnmock('../../entitlement-v2');
    }
  }, 60_000);
});

describe('Agency not on sale', () => {
  it('Home: no button, no card, trial or "charged" wording; it says the plan opens shortly', () => {
    const agency = card('Agency', EVERY, CLOSED);
    expect([agency.tag, agency.action, agency.href]).toEqual([
      'opens shortly',
      'Opens shortly',
      null,
    ]);
    expect(JSON.stringify(agency)).not.toMatch(/card|trial|charged/i);
    // The body and the lines are the plan's, as on sale.
    expect(agency.body).toBe(SHOWN_HOME[2]!.body);
    expect(agency.lines).toEqual(AGENCY_LINES);
    // Free and Pro are as on sale.
    expect(cards(EVERY, CLOSED).filter((c) => c.name !== 'Agency')).toEqual(
      SHOWN_HOME.filter((c) => c.name !== 'Agency'),
    );
  });

  it('Sign-up: the footer names no trial and no card for Agency, and says the plan opens', () => {
    const f = foot(signupHtml(EVERY, false));
    expect(f).toBe(
      'After 14 days the account is Free. Pro is $19 a month only if you choose it. Agencies: 25 sites under your brand (coming soon), $99 a month. The Agency plan opens shortly.',
    );
    expect(f.slice(f.indexOf('Agencies:'))).not.toMatch(/trial|card|charged/i);
    expect(tableRows(signupHtml(EVERY, false))).toEqual(SHOWN_SIGNUP_ROWS);
  });

  it('closed, with the brand hidden: neither the brand nor the trial', () => {
    expect(foot(signupHtml(hide('agency_white_label'), false))).toBe(
      'After 14 days the account is Free. Pro is $19 a month only if you choose it. Agencies: 25 sites, $99 a month. The Agency plan opens shortly.',
    );
  });
});

describe('billing not public: Pro cannot be bought, so no page offers it at a price', () => {
  it('Home: Pro’s tag names no paid plan, and the rest stays', () => {
    const off = cards(EVERY, { ...CLOSED, billingOpen: false });
    expect(off.find((c) => c.name === 'Pro')!.tag).toBe('14 days of Pro, no card');
    const untagged = (c: CardText) => ({ ...c, tag: c.name === 'Pro' ? '' : c.tag });
    expect(off.map(untagged)).toEqual(cards(EVERY, CLOSED).map(untagged));
  });

  it('Home: billing on, Pro’s tag is the approved file’s', () => {
    expect(card('Pro', EVERY, { billingOpen: true }).tag).toBe(SHOWN_HOME[1]!.tag);
  });

  it('Sign-up: the footer names no Pro price, and says paid plans open', () => {
    expect(foot(signupHtml(EVERY, false, false))).toBe(BILLING_OFF_FOOT);
    expect(foot(signupHtml(EVERY, true, true))).toBe(LOCKED_SIGNUP_FOOT);
    expect(signupHtml(hide('pages_2000'), true, true)).toBe(signupHtml(hide('pages_2000')));
  });
});

describe('the entry points read the switch and the flags', () => {
  const open = () => {
    vi.stubEnv('V2_BILLING', '1');
    vi.stubEnv('V2_BILLING_ONLY_USER', '');
    vi.stubEnv('V2_AGENCY_SALES', '1');
  };

  const liveHome = async () => {
    vi.resetModules();
    const { LiveHome } = await import('../../../components/v2/screens/home/LiveHome');
    return cardsOf(renderToStaticMarkup(<LiveHome />));
  };

  it('LiveHome: V2_HIDE_FEATURES drops the competitor and the page limit', async () => {
    open();
    vi.stubEnv('V2_HIDE_FEATURES', 'competitors,pages_2000');
    const pro = (await liveHome()).find((c) => c.name === 'Pro')!;
    expect(pro.lines.slice(0, 4)).toEqual([
      '5 sites',
      'weekly re-check and alerts',
      'every fix, with packets',
      'PDF, CSV and JSON export',
    ]);
    vi.stubEnv('V2_HIDE_FEATURES', '');
    expect((await liveHome()).find((c) => c.name === 'Pro')!.lines).toEqual(PRO_LINES);
  }, 60_000);

  it('LiveHome: Agency’s trial only with V2_BILLING public, V2_AGENCY_SALES on and the door open', async () => {
    const agency = async () => (await liveHome()).find((c) => c.name === 'Agency')!;
    open();
    vi.stubEnv('V2_ACCOUNT_DOOR', '1');
    expect((await agency()).tag).toBe('14-day trial');
    vi.stubEnv('V2_AGENCY_SALES', '');
    expect((await agency()).tag).toBe('opens shortly');
    open();
    vi.stubEnv('V2_BILLING', '');
    expect((await agency()).tag).toBe('opens shortly');
    open();
    vi.stubEnv('V2_BILLING_ONLY_USER', 'some-user');
    expect((await agency()).tag).toBe('opens shortly');
  }, 60_000);

  const signupPage = async () => {
    vi.resetModules();
    vi.stubEnv('V2_ACCOUNT_DOOR', '1');
    const { default: SignupPage } = await import('../../../app/(account)/signup/page');
    return renderToStaticMarkup(<SignupPage />);
  };

  it('/signup: V2_HIDE_FEATURES drops staging, the brand and the page limit', async () => {
    open();
    vi.stubEnv('V2_HIDE_FEATURES', 'staging_deploys,agency_domain,pages_2000');
    const html = await signupPage();
    expect(tableRows(html)).toContain('One competitor, PDF, CSV and JSON export');
    expect(tableRows(html)).toContain('Weekly checks, alerts to Slack, up to 5 sites');
    expect(foot(html)).toBe(
      'After 14 days the account is Free. Pro is $19 a month only if you choose it. Agencies: 25 sites, $99 a month, 14-day trial with a card.',
    );
  }, 60_000);

  it('/signup: the trial with a card only with V2_BILLING public and V2_AGENCY_SALES on', async () => {
    open();
    expect(foot(await signupPage())).toBe(LOCKED_SIGNUP_FOOT);
    vi.stubEnv('V2_AGENCY_SALES', '');
    expect(foot(await signupPage())).toContain('The Agency plan opens shortly.');
    open();
    vi.stubEnv('V2_BILLING', '');
    expect(foot(await signupPage())).not.toMatch(/trial with a card/);
  }, 60_000);

  const liveHomeHtml = async () => {
    vi.resetModules();
    const { LiveHome } = await import('../../../components/v2/screens/home/LiveHome');
    return renderToStaticMarkup(<LiveHome />);
  };

  it('LiveHome: Agency on sale and the door open, its card’s button goes to the trial page', async () => {
    open();
    vi.stubEnv('V2_ACCOUNT_DOOR', '1');
    const html = await liveHomeHtml();
    expect(buttonHrefs(html)).toEqual({
      Free: '/signup',
      Pro: '/signup',
      Agency: '/agency-trial',
    });
    expect(cardsOf(html).find((c) => c.name === 'Agency')!.action).toBe('Start a 14-day trial');
    vi.stubEnv('V2_AGENCY_SALES', '');
    const closed = await liveHomeHtml();
    expect(buttonHrefs(closed)).toEqual({ Free: '/signup', Pro: '/signup', Agency: null });
    expect(cardsOf(closed).find((c) => c.name === 'Agency')!.action).toBe('Opens shortly');
    // The door shut: no plan has a button, Agency's on sale or not.
    open();
    vi.stubEnv('V2_ACCOUNT_DOOR', '');
    expect(buttonHrefs(await liveHomeHtml())).toEqual({ Free: null, Pro: null, Agency: null });
  }, 60_000);

  it('LiveHome: Pro’s tag says "free" only while V2_BILLING is public', async () => {
    const pro = async () => (await liveHome()).find((c) => c.name === 'Pro')!;
    open();
    expect((await pro()).tag).toBe(SHOWN_HOME[1]!.tag);
    vi.stubEnv('V2_BILLING', '');
    expect((await pro()).tag).toBe('14 days of Pro, no card');
    open();
    vi.stubEnv('V2_BILLING_ONLY_USER', 'some-user');
    expect((await pro()).tag).toBe('14 days of Pro, no card');
  }, 60_000);

  it('/signup: Pro’s price only while V2_BILLING is public', async () => {
    open();
    expect(foot(await signupPage())).toBe(LOCKED_SIGNUP_FOOT);
    vi.stubEnv('V2_BILLING', '');
    expect(foot(await signupPage())).toBe(BILLING_OFF_FOOT);
    open();
    vi.stubEnv('V2_BILLING_ONLY_USER', 'some-user');
    expect(foot(await signupPage())).toBe(BILLING_OFF_FOOT);
  }, 60_000);
});
