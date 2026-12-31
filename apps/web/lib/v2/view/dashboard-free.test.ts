/**
 * The dashboard of an account on Free (d1 v2-dashboard-free.html, handoff free.md): a headline card
 * with the site's facts, the sites, the fixes Free opens and the rest named with a Pro tag, what Pro
 * adds, and Free's limits. Each case reads the vector that tells its screen from its neighbours: the
 * plan by its effective tier, never trialled against back from a trial.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  freeBackDataset,
  freeBackViewer,
  freeChangeViewer,
  freeFirstViewer,
  freePausedDataset,
  freeProvenDataset,
  freeProvenViewer,
  PROVEN_CHECK_ID,
  PROVEN_FIX_ID,
  freeRechecksViewer,
  ACCOUNT_VIEWERS,
  dashboardPreview,
} from '../../../app/(v2-preview)/v2-preview/_preview/accounts';
import { fixture } from '../fixtures';
import { dashboardView } from './dashboard';
import { proofHref } from './fix-proof-link';
import { viewAt } from './account';
import { FREE_FIXES, placeOrder } from './free-fixes';
import { GATES } from '../../entitlement-v2';

const back = () => dashboardView(freeBackDataset(), freeBackViewer());
const first = () => dashboardView(fixture('bad-site'), freeFirstViewer());

describe('the Free dashboard is picked by the effective tier', () => {
  it('is drawn for an account on Free, back from its trial', () => {
    expect(back().free).not.toBeNull();
  });
  it('is drawn for an account on Free that never had a trial, at its first result', () => {
    expect(first().free).not.toBeNull();
  });
  it('is not drawn on a trial or on Pro', () => {
    expect(dashboardView(fixture('bad-site'), ACCOUNT_VIEWERS.home()).free).toBeNull();
    expect(dashboardView(fixture('bad-site'), ACCOUNT_VIEWERS.day0()).free).toBeNull();
  });
});

describe('Back on Free, with data (screen 1)', () => {
  const d = freeBackDataset();
  const v = viewAt(d, freeBackViewer());
  const latest = d.checks
    .filter((c) => c.site_id === v.d.sites[0]!.id && c.status === 'finished')
    .sort((a, b) => Date.parse(a.finished_at!) - Date.parse(b.finished_at!))
    .at(-1)!;
  const order = placeOrder(v.d, latest, 'free');
  const open = order.slice(0, FREE_FIXES);

  it('names the fixes open, on the one site checked, and the first by its number', () => {
    const head = back().free!.head;
    expect(head.screen).toBe('back');
    expect(head.title).toBe(
      `${open.length} fixes are open on example-outfitter.com. Fix ${open[0]!.number} is ${head.firstEffort}.`,
    );
  });

  it('says when Free checks the site, from its saved weekday, and when it runs next', () => {
    const head = back().free!.head;
    expect(head.body).toBe(
      `Free checks example-outfitter.com on the first Friday of each month and opens the ${open.length} fixes with the largest effect. The next check is Fri 4 Dec around 06:00 EST.`,
    );
    expect(head.facts.find((f) => f.label === 'Next check')!.value).toBe(
      'Fri 4 Dec around 06:00 EST',
    );
  });

  it('notes the sites checked and paused above the table', () => {
    expect(back().free!.sitesNote).toBe(back().sites.note);
  });

  it('dates the card and names the plan', () => {
    expect(back().free!.head.line).toBe('Sun 8 Nov 2026 · Free');
  });

  it('opens the first fix as its one primary action, and Plan & billing beside it', () => {
    const [primary, pro] = back().free!.head.actions;
    expect(primary!.label).toBe(`Open Fix ${open[0]!.number}`);
    expect(primary!.primary).toBe(true);
    expect(primary!.href).toContain(open[0]!.id);
    expect(pro!.label).toBe('Keep Pro, $19 a month');
    expect(pro!.href).toBe('/settings/plan');
    expect(pro!.primary).toBeFalsy();
  });

  it("lists the site's facts: both grades, the fixes open, the next check", () => {
    const { factsTitle, facts } = back().free!.head;
    expect(factsTitle).toBe('example-outfitter.com');
    expect(facts.map((f) => f.label)).toEqual([
      'Technical SEO',
      'AI readability',
      'Fixes',
      'Next check',
    ]);
    const fixes = facts.find((f) => f.label === 'Fixes')!;
    expect(fixes.value).toBe(`${open.length} of ${order.length} open`);
    expect(fixes.sub).toBe(`The other ${order.length - open.length} with Pro`);
    expect(facts.find((f) => f.label === 'Next check')!.sub).toBe('Monthly on Free');
  });

  it('lists the fixes Free opens with their link, then the next three named with a Pro tag', () => {
    const fixes = back().free!.fixes!;
    expect(fixes.rows.map((r) => r.key)).toEqual(order.slice(0, 6).map((f) => f.id));
    expect(fixes.rows.slice(0, 3).every((r) => r.open?.label === 'Open the fix')).toBe(true);
    expect(fixes.rows.slice(3).every((r) => r.open === null && r.pro)).toBe(true);
    expect(fixes.foot).toBe(`And ${order.length - 6} more. Their steps open with Pro.`);
  });

  it('tags no fix to start with once the first check is past', () => {
    expect(back().free!.fixes!.rows.some((r) => r.start)).toBe(false);
  });

  it('heads the fixes with what Free opens, and the check they come from', () => {
    expect(back().free!.fixes!.line).toBe(
      `${open.length} of ${order.length} open on Free · check of Fri 30 Oct · largest effect first`,
    );
  });

  it('lists each site, the paused ones as paused on Free with their next check on Pro', () => {
    const rows = back().free!.sites;
    expect(rows.map((r) => r.host)).toEqual(v.d.sites.map((s) => s.host));
    const paused = rows.filter((r) => r.paused);
    expect(paused.length).toBe(v.d.sites.length - 1);
    expect(paused.every((r) => r.line === 'Paused · history kept' && r.next === 'With Pro')).toBe(
      true,
    );
    expect(rows[0]!.paused).toBe(false);
  });

  it("offers Pro as Keep Pro, with Pro's price both ways", () => {
    const pro = back().free!.pro;
    expect(pro.title).toBe('What Pro adds');
    expect(pro.line).toBe('$19 a month, or $190 a year');
    expect(pro.action.label).toBe('Keep Pro, $19 a month');
    expect(pro.action.href).toBe('/settings/plan');
  });

  it("states Free's limits from the gates", () => {
    const limits = back().free!.limits;
    expect(limits.map((l) => [l.label, l.value])).toEqual([
      ['Sites checked', `1 of ${GATES.free.sites}`],
      ['Seats', `1 of ${GATES.free.seats}`],
      ['Re-checks', `${GATES.free.manualChecksPerSiteDay} a day`],
      ['Fixes you can open', `${GATES.free.fixesVisible} a check`],
    ]);
  });
});

describe('First check done, never trialled (screen 7)', () => {
  it('says the first check is done, with the fixes found and those Free opens', () => {
    const f = first().free!;
    const total = f.fixes!.total;
    expect(f.head.screen).toBe('first');
    expect(f.head.title).toBe(`First check done. ${total} fixes, 3 open on Free.`);
  });

  it('offers the trial beside the first fix, and the Pro card says it is free', () => {
    const f = first().free!;
    expect(f.head.actions.map((a) => a.label)).toEqual([
      expect.stringMatching(/^Open Fix \d+$/),
      'Start 14 days of Pro',
    ]);
    expect(f.head.actions[1]!.href).toBe('/settings/plan');
    expect(f.pro.action.label).toBe('Start 14 days of Pro');
    expect(f.pro.line).toBe('$19 a month, or $190 a year · 14 days free, no card');
  });

  it('offers Pro bought directly beside the trial on the Pro card (#498)', () => {
    const { action, buy } = first().free!.pro;
    expect(action.label).toBe('Start 14 days of Pro');
    expect(buy).toMatchObject({
      label: 'Buy Pro, $19 a month',
      href: '/api/billing/checkout',
      method: 'post',
      fields: { plan: 'pro', interval: 'month', accountId: freeFirstViewer().accountId },
      primary: false,
    });
  });

  it('offers no direct purchase once the trial is used: Keep Pro stands there', () => {
    expect(back().free!.pro.buy).toBeNull();
  });

  it('runs monthly on Free whatever the saved cadence, and says so in the next check', () => {
    const f = first().free!;
    expect(f.head.facts.find((x) => x.label === 'Next check')!.value).toBe(
      'Fri 6 Nov around 06:00 EST',
    );
    expect(f.sites[0]!.line).toBe('monthly, first Fri');
  });

  it('marks the first fix to start with', () => {
    const rows = first().free!.fixes!.rows;
    expect(rows[0]!.start).toBe(true);
    expect(rows.slice(1).some((r) => r.start)).toBe(false);
  });
});

describe('First check done with nothing to fix (clean-site, stand-in Free account)', () => {
  const clean = () => dashboardPreview('clean').free!;
  it('says there is nothing to fix, not "0 fixes"', () => {
    expect(clean().head.title).toBe('First check done. Nothing to fix on trailhead.example.');
    expect(clean().head.title).not.toContain('0 fixes');
  });
  it('makes the Pro action the one primary when there is no fix to open', () => {
    const actions = clean().head.actions;
    expect(actions.map((a) => [a.label, a.primary])).toEqual([['Start 14 days of Pro', true]]);
  });
  it('lists no fixes card, and says none were found in the facts', () => {
    expect(clean().fixes).toBeNull();
    expect(clean().head.facts.find((f) => f.key === 'fixes')!.value).toBe('none found');
  });
  it('counts the owner as the one seat', () => {
    expect(clean().limits.find((l) => l.key === 'seats')!.value).toBe('1 of 1');
  });
});

describe('A second site on Free (screen 4)', () => {
  const paused = () => dashboardView(freePausedDataset(), freeBackViewer()).free!;

  it('says Free checks one site, so the other is paused', () => {
    expect(paused().head.screen).toBe('paused');
    expect(paused().head.title).toBe('Free checks one site, so nahltech.com is paused.');
  });

  it('offers Pro as the primary, and removing the checked site from its settings', () => {
    const [keep, remove] = paused().head.actions;
    expect([keep!.label, keep!.primary]).toEqual(['Keep Pro, $19 a month', true]);
    expect(remove!.label).toBe('Remove this site');
    expect(remove!.href).toBe('/sites/50000000-0000-4000-8000-000000000001#settings');
  });

  it('says how a removed site goes, from the purge window', () => {
    expect(paused().head.body).toBe(
      'Pro checks both again. Or remove example-outfitter.com and add nahltech.com in its place. Its history is deleted 7 days after you remove it.',
    );
  });

  it('compares the sites each plan checks, and names the paused one', () => {
    const { factsTitle, facts } = paused().head;
    expect(factsTitle).toBe('Sites');
    expect(facts.map((f) => [f.label, f.value, f.sub])).toEqual([
      ['Free', '1 site', 'Checked monthly'],
      ['Pro', `${GATES.pro.sites} sites`, 'Checked weekly'],
      ['nahltech.com', 'paused', 'Its history is kept'],
    ]);
  });

  it('is not the screen when several sites are paused', () => {
    expect(back().free!.head.screen).toBe('back');
  });
});

describe('Both re-checks used (screen 3)', () => {
  const viewer = freeRechecksViewer;
  const used = () => dashboardView(fixture('bad-site'), viewer()).free!;
  const d = fixture('bad-site');
  const counted = d.checks
    .filter(
      (c) =>
        c.site_id === '50000000-0000-4000-8000-000000000001' &&
        (c.trigger === 'manual' || c.trigger === 'fix_recheck') &&
        Date.parse(c.queued_at) > Date.parse('2026-10-29T13:00:00Z') - 86_400_000 &&
        Date.parse(c.queued_at) <= Date.parse('2026-10-29T13:00:00Z'),
    )
    .sort((a, b) => Date.parse(a.queued_at) - Date.parse(b.queued_at));

  it('is the screen when the re-checks in the last 24 hours reach the cap', () => {
    expect(counted.length).toBe(GATES.free.manualChecksPerSiteDay);
    expect(used().head.screen).toBe('rechecks');
    expect(used().head.title).toBe(
      'You have used both re-checks of example-outfitter.com in the last 24 hours.',
    );
  });

  it('lists each counted re-check, then when the next is free: the first one plus 24 hours', () => {
    const { factsTitle, facts } = used().head;
    expect(factsTitle).toBe('Re-checks, last 24 hours');
    expect(facts.map((f) => f.value)).toEqual([
      'a fix re-check',
      'run by you',
      expect.stringContaining('Thu 29 Oct'),
    ]);
    expect(facts.at(-1)!.label).toBe('Next');
  });

  it('makes Pro the primary action', () => {
    expect(used().head.actions.map((a) => [a.label, a.primary])).toEqual([
      ['Start 14 days of Pro', true],
    ]);
  });

  it('is not the screen once the first re-check is more than 24 hours old', () => {
    const later = { ...viewer(), now: '2026-10-29T23:00:00Z' };
    expect(dashboardView(fixture('bad-site'), later).free!.head.screen).not.toBe('rechecks');
  });
});

describe('Fixed, and proven (screen 2)', () => {
  const proven = () => dashboardView(freeProvenDataset(), freeProvenViewer()).free!;

  it('says which crawler can read the site again, from the fix that was proven', () => {
    expect(proven().head.screen).toBe('proven');
    expect(proven().head.title).toBe(
      'Fixed, and proven: GPTBot and PerplexityBot can read example-outfitter.com again.',
    );
  });

  it('says when it was marked done and when the re-check verified it', () => {
    expect(proven().head.body).toMatch(
      /^You marked Fix 1 done at \d\d:\d\d [A-Z]+\. The re-check at \d\d:\d\d [A-Z]+ verified it\.$/,
    );
  });

  it('opens the proof as its one primary, with the Pro action beside it', () => {
    const [proof, pro] = proven().head.actions;
    expect([proof!.label, proof!.primary, proof!.href]).toEqual([
      'Open the proof',
      true,
      proofHref({ fixId: PROVEN_FIX_ID, checkId: PROVEN_CHECK_ID, at: '2026-10-28T20:04:30Z' }),
    ]);
    expect([pro!.label, pro!.primary]).toEqual(['Start 14 days of Pro', false]);
  });

  it('compares AI readability before and after, and counts the re-checks used', () => {
    const { factsTitle, facts } = proven().head;
    expect(factsTitle).toBe('Fix 1 · before and after');
    expect(facts.map((f) => f.key)).toEqual(['before', 'after', 'rechecks']);
    expect(facts[0]!.grade).not.toBeNull();
    expect(facts[1]!.grade).not.toBeNull();
    expect(facts[2]!.value).toBe(`1 of ${GATES.free.manualChecksPerSiteDay}`);
  });

  it('is not the screen when the latest check is not the re-check that proved a fix', () => {
    const later = { ...freeProvenViewer(), now: '2026-10-29T13:30:00Z' };
    expect(dashboardView(freeProvenDataset(), later).free!.head.screen).not.toBe('proven');
  });
});

describe('A change the scheduled check found (screen 9)', () => {
  const change = () => dashboardView(fixture('bad-site'), freeChangeViewer()).free!;
  const record = fixture('bad-site').changes.find(
    (c) => c.id === '90000000-0000-4000-8000-000000000001',
  )!;

  it('names the crawler, the site and the day the cause changed, from the change record', () => {
    expect(record.ua).toBe('Claude-SearchBot');
    expect(change().head.screen).toBe('change');
    expect(change().head.title).toMatch(
      /^Claude-SearchBot has been blocked on example-outfitter\.com since \w{3} \d+ \w{3}\.$/,
    );
  });

  it('carries the blocking verdict behind its "blocked", and none on other screens', () => {
    const verdict = fixture('bad-site')
      .checks.find((c) => c.id === record.check_id)!
      .crawlers.find((c) => c.ua === record.ua)!.verdict;
    expect(change().head.verdicts).toEqual([verdict]);
    expect(back().free!.head.verdicts).toEqual([]);
  });

  it('opens the fix that undoes it as the one primary, when Free opens that fix', () => {
    const [open, pro] = change().head.actions;
    expect([open!.label, open!.primary]).toEqual(['Open Fix 0', true]);
    expect(open!.href).toContain(record.fix_id!);
    expect([pro!.label, pro!.primary]).toEqual(['Start 14 days of Pro', false]);
  });

  it('lists what changed: the file and its added lines, the grade move, how long it took', () => {
    const { factsTitle, facts } = change().head;
    expect(factsTitle).toBe('What changed');
    expect(facts.map((f) => f.key)).toEqual(['where', 'grade', 'found']);
    expect(facts[0]!.label).toBe('robots.txt');
    expect(facts[0]!.value).toBe(record.cause!.diff!.added.join(' · '));
    expect(facts[1]!.value).toBe('D 41 → F 22');
  });

  it('is not the screen when the check that found it ran during the trial', () => {
    // Back on Free on 8 Nov, the latest check is still Fri 30 Oct's, run while on the trial.
    const v = dashboardView(freeBackDataset(), freeBackViewer()).free!;
    expect(v.head.screen).toBe('back');
  });
});

describe('What Pro adds, by the reader’s switches', () => {
  const LAB = 'b0000000-0000-4000-8000-000000000001';
  const CUSTOMER = 'b0000000-0000-4000-8000-000000000002';
  const WEEKLY = 'Weekly, not monthly: a change is found within a week';
  const DAILY = 'Watched every day, robots.txt every hour: a change is found the day it happens';
  const SLACK = '5 sites, 2 seats, Slack alerts';
  const ALERTS = '5 sites, 2 seats, alerts by email or Slack';
  const WEBHOOKS = '5 sites, 2 seats, alerts by email, Slack or webhook';
  const rows = (userId: string | null = CUSTOMER) => {
    const { rows } = dashboardView(freeBackDataset(), { ...freeBackViewer(), userId }).free!.pro;
    const value = (key: string) => rows.find((r) => r.key === key)!.value;
    return [value('checks'), value('sites')];
  };
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['', '', '', '', [WEEKLY, SLACK]],
    ['1', '', '', '', [DAILY, SLACK]],
    ['', '1', '1', '', [WEEKLY, ALERTS]],
    ['1', '1', '1', '', [DAILY, ALERTS]],
    ['', '1', '1', '1', [WEEKLY, WEBHOOKS]],
    ['1', '1', '1', '1', [DAILY, WEBHOOKS]],
    // Incidents send nothing without the engine, so they are not on, whatever webhooks are.
    ['1', '', '1', '', [DAILY, SLACK]],
    ['1', '', '1', '1', [DAILY, SLACK]],
    ['1', '1', '', '1', [DAILY, SLACK]],
  ])(
    'screens %j, engine %j, incident alerts %j, webhooks %j',
    (ui, engine, incidents, webhooks, said) => {
      vi.stubEnv('V2_MONITORING_UI', ui);
      vi.stubEnv('V2_MONITORING_ENGINE', engine);
      vi.stubEnv('V2_INCIDENT_ALERTS', incidents);
      vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', webhooks);
      expect(rows()).toEqual(said);
    },
  );

  it('at preview, for a listed reader only', () => {
    for (const name of ['V2_MONITORING_UI', 'V2_MONITORING_ENGINE', 'V2_INCIDENT_ALERTS'])
      vi.stubEnv(name, 'preview');
    vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', '');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', LAB);
    expect(rows(LAB)).toEqual([DAILY, ALERTS]);
    expect(rows(CUSTOMER)).toEqual([WEEKLY, SLACK]);
    expect(rows(null)).toEqual([WEEKLY, SLACK]);
  });

  it('names the webhook to a listed reader alone while webhooks are at preview', () => {
    vi.stubEnv('V2_MONITORING_UI', '1');
    vi.stubEnv('V2_MONITORING_ENGINE', '1');
    vi.stubEnv('V2_INCIDENT_ALERTS', '1');
    vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', LAB);
    expect(rows(LAB)).toEqual([DAILY, WEBHOOKS]);
    expect(rows(CUSTOMER)).toEqual([DAILY, ALERTS]);
    expect(rows(null)).toEqual([DAILY, ALERTS]);
  });
});
