/**
 * The dashboard of an account on Free (d1 v2-dashboard-free.html, handoff free.md): a headline card
 * with the site's facts, the sites, the fixes Free opens and the rest named with a Pro tag, what Pro
 * adds, and Free's limits. Each case reads the vector that tells its screen from its neighbours: the
 * plan by its effective tier, never trialled against back from a trial.
 */
import { describe, expect, it } from 'vitest';
import {
  freeBackDataset,
  freeBackViewer,
  freeFirstViewer,
  ACCOUNT_VIEWERS,
  dashboardPreview,
} from '../../../app/(v2-preview)/v2-preview/_preview/accounts';
import { fixture } from '../fixtures';
import { dashboardView } from './dashboard';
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
