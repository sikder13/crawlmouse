/**
 * Settings (Final-Settings) against values worked out by hand: bad-site at its as_of (Fri 30 Oct
 * 10:05Z), and the stand-in Free account.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ACCOUNT_VIEWERS,
  CLEAN_VIEWER,
  freeBackDataset,
  freeBackViewer,
} from '../../../app/(v2-preview)/v2-preview/_preview/accounts';
import { fixture } from '../fixtures';
import type { Viewer } from './account';
import { settingsNotice } from '../copy/settings-notices';
import { noticeHead, settingsView } from './settings';

const home = () => settingsView(fixture('bad-site'), ACCOUNT_VIEWERS.home());
const free = () => settingsView(fixture('clean-site'), CLEAN_VIEWER);

describe('Settings, the account', () => {
  it('names the address and the trial in the header', () => {
    expect(home().header.line).toBe('you@company.com · Pro trial, 8 days left');
    expect(free().header.line).toBe('owner@trailhead.example · Free');
  });

  it('fills the form from the account and saves it with Save, the page’s orange action', () => {
    const a = home().account;
    expect(a.email).toMatchObject({ label: 'Email', name: 'newEmail', value: 'you@company.com' });
    expect(a.name).toMatchObject({
      label: 'Name',
      name: 'name',
      value: '',
      placeholder: 'Optional',
    });
    expect(a.signIn.text).toBe(
      'Email link only; there is no password to lose. Links work once, for 15 minutes.',
    );
    expect(a.save).toMatchObject({
      label: 'Save',
      href: '/api/account',
      method: 'post',
      primary: true,
      fields: { _method: 'PATCH' },
    });
  });
});

describe('Settings, email', () => {
  it('lists the three kinds, each sender from CC-25’s constants, and the reminder three days before', () => {
    // trial_ends_at 8 Nov 02:41Z; three days before is 5 Nov 02:41Z, Wed 4 Nov 21:41 in Indiana.
    expect(home().email.rows.map((r) => [r.label, r.detail, r.control])).toEqual([
      ['Sign-in links', 'when you ask for one · magic@crawlmouse.com', { always: 'always' }],
      [
        'A note when a check finds a change',
        'alerts@crawlmouse.com · per the rules under Alerts',
        expect.objectContaining({ name: 'change_notes', on: true }),
      ],
      [
        'One reminder three days before the 14 days end',
        'Wed 4 Nov',
        expect.objectContaining({ name: 'trial_reminder', on: true }),
      ],
    ]);
    expect(home().email.foot).toBe(
      'Those are the three kinds from us. If you pay, Stripe sends the receipts. There is no newsletter and no product-update mail to unsubscribe from.',
    );
  });

  it('dates no reminder for an account with no trial', () => {
    expect(free().email.rows[2]!.detail).toBe('only during a trial');
  });
});

describe('Settings, what the change note is, by the reader’s switches', () => {
  const LAB = 'b0000000-0000-4000-8000-000000000001';
  const CUSTOMER = 'b0000000-0000-4000-8000-000000000002';
  const RULES = 'alerts@crawlmouse.com · per the rules under Alerts';
  const PLAIN =
    'alerts@crawlmouse.com · one email after a check that finds a change such as a crawler newly blocked or a grade moved a full letter';
  const note = (data: 'bad-site' | 'clean-site', viewer: Viewer, userId: string | null) =>
    settingsView(fixture(data), { ...viewer, userId }).email.rows.find(
      (r) => r.kind === 'change_note',
    )!.detail;
  const onFree = (userId: string | null = CUSTOMER) => note('clean-site', CLEAN_VIEWER, userId);
  const onPro = (userId: string | null = CUSTOMER) =>
    note('bad-site', ACCOUNT_VIEWERS.home(), userId);
  const switches = (ui: string, engine: string, incidents: string) => {
    vi.stubEnv('V2_MONITORING_UI', ui);
    vi.stubEnv('V2_MONITORING_ENGINE', engine);
    vi.stubEnv('V2_INCIDENT_ALERTS', incidents);
  };
  afterEach(() => vi.unstubAllEnvs());

  // Alerts shows Free the plan only with all three on; with any off the text stays.
  it.each([
    ['', '', '', RULES],
    ['1', '', '', RULES],
    ['1', '1', '', RULES],
    ['1', '', '1', RULES],
    ['', '1', '1', RULES],
    ['1', '1', '1', PLAIN],
  ])('on Free, screens %j, engine %j, incident alerts %j', (ui, engine, incidents, said) => {
    switches(ui, engine, incidents);
    expect(onFree()).toBe(said);
    expect(onPro()).toBe(RULES);
  });

  it('at preview, for a listed Free reader only', () => {
    switches('preview', 'preview', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', LAB);
    expect(onFree(LAB)).toBe(PLAIN);
    expect(onFree(CUSTOMER)).toBe(RULES);
    expect(onFree(null)).toBe(RULES);
    expect(onPro(LAB)).toBe(RULES);
  });
});

describe('Settings, the plan', () => {
  it('reads the trial, the slots and the largest site against the plan’s page cap', () => {
    const p = home().plan;
    expect([p.name, p.left, p.note]).toEqual([
      'Pro, trial',
      '8 days left',
      'Ends Sat 7 Nov. No card on file; nothing is charged unless you add one and choose Pro.',
    ]);
    // Four primary sites (staging holds no slot, Q10) of the plan's five; 214 pages, the most crawled.
    expect(p.usage).toEqual([
      ['Sites', '4 of 5'],
      ['Pages crawled, largest site', '214 of 2,000'],
    ]);
    expect(p.keep).toMatchObject({ label: 'Keep Pro, $19 a month', href: '/api/billing/checkout' });
    expect(p.other).toBe('Or $190 a year. Agency, $99 a month: 25 client sites and 5 seats.');
    expect(p.terms.map((t) => [t.label, t.text, t.action?.label ?? null])).toEqual([
      [
        'Cancel',
        'Nothing to cancel on a trial; it ends by itself. On Pro or Agency, "Cancel, back to Free" sits here: two clicks, effective at the end of the paid month. Nothing you can see is deleted.',
        null,
      ],
      // No card, so no charge yet and no Stripe customer whose portal lists receipts.
      ['Receipts', 'Emailed by Stripe after each charge; there has been no charge yet.', null],
    ]);
  });

  it('reads 0 pages for a site whose first audit has not finished', () => {
    // The stand-in account began 15:30Z on 27 Oct; its audit finished 15:31Z.
    const p = settingsView(fixture('clean-site'), {
      ...CLEAN_VIEWER,
      now: '2026-10-27T15:30:30Z',
    }).plan;
    expect(p.usage[1]).toEqual(['Pages crawled, largest site', '0 of 500']);
  });

  it('on Free, reads Free’s limits and offers Pro', () => {
    const p = free().plan;
    expect([p.name, p.left]).toEqual(['Free', null]);
    expect(p.usage).toEqual([
      ['Sites', '1 of 1'],
      ['Pages crawled, largest site', '38 of 500'],
    ]);
    expect(p.keep).toMatchObject({ label: 'Choose Pro, $19 a month' });
  });
});

describe('Settings, the danger zone', () => {
  it('counts every site the deletion removes, staging included, and says how long it can be undone', () => {
    const d = home().danger;
    expect(d.text).toBe(
      'Removes all five sites, their history and reports. Takes effect after a confirmation link. For seven days the restore link in that email undoes it; after that the account is erased, apart from the few things the confirmation page lists.',
    );
    // "Delete…" opens the confirmation step, where the owner re-types the hostname.
    expect(d.action).toMatchObject({ label: 'Delete…', href: '/settings/delete', method: 'get' });
    expect(free().danger.text).toMatch(/^Removes the site, its history and reports\. /);
  });
});

describe('Settings, on a trial with a card and on a plan past due (challenged-site)', () => {
  const ch = fixture('challenged-site');

  it('on Kestrel’s Agency trial: no Keep, a cancel, the billing portal, and Agency’s yearly price', () => {
    const p = settingsView(ch, {
      accountId: 'a0000000-0000-4000-8000-0000000000ca',
      now: ch.as_of,
    }).plan;
    expect(p.name).toBe('Agency, trial');
    expect(p.note).toBe('Ends Mon 16 Nov. The card ending 4242 is charged then unless you cancel.');
    expect(p.keep).toBeNull();
    // No Keep on a card trial, so the plan's own prices lead.
    expect(p.other).toBe('Agency is $99 a month, or $990 a year.');
    expect(p.terms.map((t) => [t.label, t.action?.label ?? null, t.action?.href ?? null])).toEqual([
      ['Cancel', 'Cancel, back to Free', '/api/billing/cancel'],
      ['Receipts', 'Billing portal', '/api/billing/portal'],
    ]);
    expect(p.terms[0]!.text).toMatch(
      /^The trial ends Mon 16 Nov and the card is charged unless you cancel: two clicks/,
    );
  });

  it('on Northwind, past due since Sun 1 Nov: the plan holds for the grace days', () => {
    // past_due since 1 Nov 14:00Z (09:00 EST); seven days on, 8 Nov 14:00Z.
    const p = settingsView(ch, ACCOUNT_VIEWERS.withheld()).plan;
    expect(p.name).toBe('Agency');
    expect(p.note).toBe(
      'The last payment failed on Sun 1 Nov. Agency stays until Sun 8 Nov; update the card in the billing portal to keep it.',
    );
    expect(p.terms.map((t) => t.action?.label ?? null)).toEqual([
      'Cancel, back to Free',
      'Billing portal',
    ]);
  });
});

describe('Settings, the Agency line under the plan’s price', () => {
  const LAB = 'b0000000-0000-4000-8000-000000000001';
  const CUSTOMER = 'b0000000-0000-4000-8000-000000000002';
  const SWITCHES = ['V2_AGENCY_TODAY', 'V2_MONITORING_ENGINE', 'V2_INCIDENT_ALERTS'];
  const ALL = '25 client sites, 5 seats, the Today board and alert routing per client.';
  const NONE = '25 client sites and 5 seats.';
  const line = (d: ReturnType<typeof fixture>, viewer: Viewer, userId = CUSTOMER) =>
    settingsView(d, { ...viewer, userId }).plan.other;
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['Free', freeBackDataset(), freeBackViewer()],
    ['a Pro trial', fixture('bad-site'), ACCOUNT_VIEWERS.home()],
  ])('on %s: names what is built, and no brand', (_plan, d, viewer) => {
    expect(line(d, viewer)).toContain(` Agency, $99 a month: ${NONE}`);
    for (const name of SWITCHES) vi.stubEnv(name, '1');
    expect(line(d, viewer)).toContain(` Agency, $99 a month: ${ALL}`);
    expect(line(d, viewer)).not.toMatch(/brand/i);
  });

  it('names each part only with its switches on for the reader', () => {
    const home = (userId?: string) => line(fixture('bad-site'), ACCOUNT_VIEWERS.home(), userId);
    vi.stubEnv('V2_AGENCY_TODAY', '1');
    expect(home()).toContain('25 client sites, 5 seats and the Today board.');
    vi.stubEnv('V2_AGENCY_TODAY', '');
    vi.stubEnv('V2_MONITORING_ENGINE', '1');
    vi.stubEnv('V2_INCIDENT_ALERTS', '1');
    expect(home()).toContain(NONE);
    for (const name of SWITCHES) vi.stubEnv(name, 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', LAB);
    expect(home(LAB)).toContain(ALL);
    expect(home(CUSTOMER)).toContain(NONE);
  });
});

describe('Settings, the card decides, not the plan (the matcher keys on card_last4)', () => {
  // The fixtures pair card and plan (bad-site: Pro, no card; Kestrel: Agency, a card), so each is
  // read here with the other: a Pro trial with a card, an Agency trial without one.
  const bad = fixture('bad-site');
  const ch = fixture('challenged-site');
  const withCard = (d: typeof bad, id: string, card: string | null) => ({
    ...d,
    accounts: d.accounts.map((a) => (a.id === id ? { ...a, card_last4: card } : a)),
  });
  /** A card on file, read by a seat that is not the owner: no digits, named in `cardsOnFile` (Q25). */
  const withheld = (d: ReturnType<typeof fixture>, id: string) => ({
    ...d,
    accounts: d.accounts.map((a) => (a.id === id ? { ...a, card_last4: null } : a)),
    cardsOnFile: [id],
  });
  const BAD = 'a0000000-0000-4000-8000-000000000001';
  const KESTREL = 'a0000000-0000-4000-8000-0000000000ca';

  it('a Pro trial with a card: no Keep, a cancel, the portal', () => {
    const p = settingsView(withCard(bad, BAD, '4242'), ACCOUNT_VIEWERS.home()).plan;
    expect(p.keep).toBeNull();
    expect(p.terms.map((t) => t.action?.href ?? null)).toEqual([
      '/api/billing/cancel',
      '/api/billing/portal',
    ]);
    expect(p.other).toBe(
      'Pro is $19 a month, or $190 a year. Agency, $99 a month: 25 client sites and 5 seats.',
    );
  });

  it('a card trial read by a seat that is not the owner: the owner manages the card, no digits (Q25)', () => {
    const p = settingsView(withheld(bad, BAD), ACCOUNT_VIEWERS.home()).plan;
    expect(p.keep).toBeNull();
    expect(p.note).toMatch(/Managed by the account owner\.$/);
    expect(JSON.stringify(p)).not.toMatch(/card ending/);
  });

  it('a withheld card on a trial set to cancel, read by an account manager: no digits, no charge said (Q25)', () => {
    const ends = bad.accounts.find((a) => a.id === BAD)!.trial_ends_at!;
    const v = settingsView(withheld(bad, BAD), ACCOUNT_VIEWERS.home(), {
      billingEnd: ends,
      role: 'account_manager',
    });
    expect(v.plan.note).toBe(
      'Pro trial until Sat 7 Nov, then Free. The card is not charged. Managed by the account owner.',
    );
    expect(v.plan.terms[0]).toMatchObject({ label: 'Cancel', action: null });
    expect(JSON.stringify(v)).not.toMatch(/card ending|charged (then|on)|unless you cancel/);
  });

  it('an Agency trial with no card: its Keep, no cancel, no portal', () => {
    const p = settingsView(withCard(ch, KESTREL, null), { accountId: KESTREL, now: ch.as_of }).plan;
    expect(p.keep).toMatchObject({ label: 'Keep Agency, $99 a month' });
    expect(p.note).toBe(
      'Ends Mon 16 Nov. No card on file; nothing is charged unless you add one and choose Agency.',
    );
    expect(p.terms.map((t) => t.action)).toEqual([null, null]);
  });

  it('past due after the grace days: on Free, and says so', () => {
    // past_due since 1 Nov 14:00Z; the seven days end 8 Nov 14:00Z.
    const p = settingsView(ch, {
      accountId: 'a0000000-0000-4000-8000-0000000000c9',
      now: '2026-11-08T14:00:00Z',
    }).plan;
    expect(p.name).toBe('Free');
    expect(p.note).toBe(
      'The last payment failed on Sun 1 Nov, and the grace days ended on Sun 8 Nov: the account is on Free. Update the card in the billing portal to choose a plan again.',
    );
  });
});

describe('Settings, billed yearly, and past due on Free', () => {
  const ch = fixture('challenged-site');
  const NW = 'a0000000-0000-4000-8000-0000000000c9';
  const yearly = {
    ...ch,
    accounts: ch.accounts.map((a) => (a.id === NW ? { ...a, billing_period_months: 12 } : a)),
  };

  it('a yearly plan cancels at the end of the paid year', () => {
    // On 31 Oct, on Agency: from 1 Nov it is past due, and a cancel then ends it at once (CC-39).
    const p = settingsView(yearly, { accountId: NW, now: '2026-10-31T12:00:00Z' }).plan;
    expect(p.terms[0]!.text).toMatch(/^Two clicks, effective at the end of the paid year\. /);
  });

  it('past due on Free offers no checkout: the card in the billing portal is the way back', () => {
    const p = settingsView(ch, { accountId: NW, now: '2026-11-08T14:00:00Z' }).plan;
    expect(p.keep).toBeNull();
    expect(p.terms[1]!.action).toMatchObject({ label: 'Billing portal' });
  });
});

describe('the plan card while paid plans are not open (F-108)', () => {
  const trialClosed = () =>
    settingsView(fixture('bad-site'), ACCOUNT_VIEWERS.home(), { billingOpen: false }).plan;
  const freeClosed = () =>
    settingsView(fixture('clean-site'), CLEAN_VIEWER, { billingOpen: false }).plan;

  it('a no-card trial has no paid button, and is told how long its trial runs', () => {
    expect(home().plan.keep).not.toBeNull();
    const p = trialClosed();
    expect(p.keep).toBeNull();
    expect(p.keepNote).toBe('Paid plans open shortly. Your trial runs to Sat 7 Nov.');
  });

  it('Free has no paid button, and is told paid plans open shortly', () => {
    expect(free().plan.keep).not.toBeNull();
    const p = freeClosed();
    expect(p.keep).toBeNull();
    expect(p.keepNote).toBe('Paid plans open shortly.');
  });

  it('with no Keep, the prices still read as prices, not as "Or …" after a button', () => {
    expect(trialClosed().other).not.toMatch(/^Or /);
    expect(freeClosed().other).not.toMatch(/^Or /);
  });

  it('with paid plans open the card is as it was, with no such sentence', () => {
    expect(home().plan.keepNote).toBeNull();
    expect(
      settingsView(fixture('bad-site'), ACCOUNT_VIEWERS.home(), { billingOpen: true }).plan,
    ).toEqual(home().plan);
  });
});

describe('Settings, the head (v2-settings.html)', () => {
  it('on the trial: the sites watched and what is connected, where the reader signs in, and the plan’s own page', () => {
    // bad-site: four sites and one staging site (staging.example-outfitter.dev) of a 5-site limit;
    // Slack and Vercel connected, Search Console not.
    const h = home().header;
    expect(h.headline).toBe('4 sites watched. Slack and Vercel are connected.');
    expect(h.body).toBe('You sign in as you@company.com. Plan and billing have their own page.');
    expect(h.action).toMatchObject({
      label: 'Go to Plan & billing',
      method: 'get',
      href: '/settings/plan',
    });
    expect(h.action?.primary).toBe(false);
    expect(h.facts).toEqual({
      title: 'This account',
      rows: [
        { label: 'Sign-in', value: 'you@company.com', note: null },
        { label: 'Sites', value: '4 of 5 slots', note: 'and a staging site' },
        { label: 'Connected', value: 'Slack, Vercel', note: null },
      ],
    });
  });

  it('on Free: the site that is checked, monthly, and nothing said paused that is not', () => {
    // The stand-in Free account: one site, trailhead.example, no integration.
    const h = free().header;
    expect(h.headline).toBe('On Free, trailhead.example is checked monthly.');
    expect(h.facts).toEqual({
      title: 'On Free',
      rows: [{ label: 'Checked', value: 'trailhead.example', note: 'Monthly' }],
    });
  });

  it('on Free with more sites and integrations: the others and the integrations are paused, kept', () => {
    const d = fixture('bad-site');
    const v = settingsView(
      {
        ...d,
        accounts: d.accounts.map((a) => ({
          ...a,
          state: 'free' as const,
          trial_ends_at: null,
          limits: { ...a.limits, sites: 1 },
          state_history: [
            ...a.state_history,
            { state: 'free' as const, since: '2026-10-30T10:00:00Z' },
          ],
        })),
      },
      ACCOUNT_VIEWERS.home(),
    );
    expect(v.header.headline).toBe(
      'On Free, example-outfitter.com is checked monthly. 3 other sites, Slack and Vercel are paused.',
    );
    expect(v.header.facts.rows).toEqual([
      { label: 'Checked', value: 'example-outfitter.com', note: 'Monthly' },
      { label: 'Paused', value: '3 sites', note: 'Kept, with their history' },
      { label: 'Slack, Vercel', value: 'paused', note: null },
    ]);
  });

  it('an account manager: no link to Plan & billing, which answers 404 for anyone but the owner', () => {
    const h = settingsView(fixture('bad-site'), ACCOUNT_VIEWERS.home(), {
      role: 'account_manager',
    }).header;
    expect(h.action).toBeNull();
    expect(h.headline).toBe('4 sites watched. Slack and Vercel are connected.');
  });

  it('before any site: ready, and the way to add one', () => {
    const d = fixture('bad-site');
    const h = settingsView({ ...d, sites: [], checks: [] }, ACCOUNT_VIEWERS.home()).header;
    expect(h.headline).toBe('Your account is ready. Add a site to begin.');
    expect(h.action).toMatchObject({ label: 'Go to Sites', href: '/dashboard', method: 'get' });
    expect(h.facts.rows.find((r) => r.label === 'Sites')?.value).toBe('none yet');
  });
});

describe('Settings, the head after a form sends the reader back (v2-settings.html screens 5 and 6)', () => {
  const header = () => home().header;

  it('with no notice: the head as it is', () => {
    expect(noticeHead(header(), null, 'you@company.com')).toEqual(header());
  });

  it('after an address change is asked for: where to look, the sentence the page said before, and how long the link works', () => {
    const h = noticeHead(
      header(),
      settingsNotice({ email: 'sent' }, 'settings'),
      'you@company.com',
    );
    expect(h.headline).toBe('Check the new address for a link.');
    expect(h.body).toBe(
      'We sent a confirmation link to the new address. The change takes effect when you open it, and the old address gets a notice with a link to undo it.',
    );
    expect(h.action).toBeNull();
    expect(h.facts).toEqual({
      title: 'The change',
      rows: [
        { label: 'From', value: 'you@company.com', note: null },
        { label: 'Link works', value: '60 minutes', note: 'Once' },
      ],
    });
  });

  it('after a refusal: the refusal is the headline, and the account’s facts stay', () => {
    const h = noticeHead(
      header(),
      settingsNotice({ error: 'address_taken' }, 'settings'),
      'you@company.com',
    );
    expect(h.headline).toBe('That address already signs in to another account.');
    expect(h.body).toBeNull();
    expect(h.action).toBeNull();
    expect(h.facts).toEqual(header().facts);
  });

  it('after a save: Saved, with the head’s facts and action', () => {
    const h = noticeHead(header(), settingsNotice({ saved: '1' }, 'settings'), 'you@company.com');
    expect(h.headline).toBe('Saved.');
    expect(h.facts).toEqual(header().facts);
    expect(h.action).toEqual(header().action);
  });
});

describe('Plan & billing, the headline (v2-plan.html)', () => {
  const ch = fixture('challenged-site');
  const NW = 'a0000000-0000-4000-8000-0000000000c9';

  it('on a trial: when it ends (bad-site’s Pro trial, Kestrel’s Agency trial with a card)', () => {
    expect(home().plan.headline).toBe('Your Pro trial ends on Sat 7 Nov.');
    const kestrel = settingsView(ch, {
      accountId: 'a0000000-0000-4000-8000-0000000000ca',
      now: ch.as_of,
    });
    expect(kestrel.plan.headline).toBe('Your Agency trial ends on Mon 16 Nov.');
  });

  it('on Free after a trial: the trial has ended, read from the state before Free', () => {
    const d = fixture('bad-site');
    const ended = {
      ...d,
      accounts: d.accounts.map((a) => ({
        ...a,
        state: 'free' as const,
        trial_ends_at: null,
        limits: { ...a.limits, sites: 1 },
        state_history: [
          ...a.state_history,
          { state: 'free' as const, since: '2026-10-30T10:00:00Z' },
        ],
      })),
    };
    expect(settingsView(ended, ACCOUNT_VIEWERS.home()).plan.headline).toBe(
      'Your Pro trial has ended. This account is on Free.',
    );
  });

  it('on Free: the one site and how often it is checked', () => {
    expect(free().plan.headline).toBe('You are on Free: 1 site, checked monthly.');
  });

  it('paid: the plan and its price, by the month or by the year (Northwind on 31 Oct)', () => {
    const at = { accountId: NW, now: '2026-10-31T12:00:00Z' };
    expect(settingsView(ch, at).plan.headline).toBe('You are on Agency, $99 a month.');
    const yearly = {
      ...ch,
      accounts: ch.accounts.map((a) => (a.id === NW ? { ...a, billing_period_months: 12 } : a)),
    };
    expect(settingsView(yearly, at).plan.headline).toBe('You are on Agency, $990 a year.');
  });

  it('set to end: until when it runs', () => {
    const p = settingsView(
      ch,
      { accountId: NW, now: '2026-10-31T12:00:00Z' },
      { billingEnd: '2026-12-07T15:00:00Z' },
    ).plan;
    expect(p.headline).toBe('Agency is cancelled. It runs until Mon 7 Dec.');
  });

  it('past due: the payment did not go through, on the plan or after the grace days on Free', () => {
    expect(settingsView(ch, ACCOUNT_VIEWERS.withheld()).plan.headline).toBe(
      'Your last payment did not go through.',
    );
    expect(settingsView(ch, { accountId: NW, now: '2026-11-08T14:00:00Z' }).plan.headline).toBe(
      'Your last payment did not go through. This account is on Free.',
    );
  });
});

describe('Plan & billing, the plan’s facts (v2-plan.html "Your plan")', () => {
  const ch = fixture('challenged-site');
  const NW = 'a0000000-0000-4000-8000-0000000000c9';
  const rows = (p: ReturnType<typeof home>['plan']) => p.facts.rows.map((r) => [r.label, r.value]);

  it('paid: the plan, the next payment from renews_at, the card, the sites', () => {
    // Northwind on 31 Oct: Agency monthly, renews 1 Nov 14:00Z (09:00 EST, Sun 1 Nov), card 4242.
    const p = settingsView(ch, { accountId: NW, now: '2026-10-31T12:00:00Z' }).plan;
    expect(p.facts.title).toBe('Your plan');
    expect(rows(p).slice(0, 3)).toEqual([
      ['Plan', 'Agency, monthly'],
      ['Next payment', 'Sun 1 Nov · $99'],
      ['Card', 'ending 4242'],
    ]);
    expect(rows(p)[3]).toEqual(['Sites', p.usage[0]![1]]);
  });

  it('set to end: no next payment, and when it ends', () => {
    const p = settingsView(
      ch,
      { accountId: NW, now: '2026-10-31T12:00:00Z' },
      { billingEnd: '2026-12-07T15:00:00Z' },
    ).plan;
    expect(rows(p).slice(0, 2)).toEqual([
      ['Plan', 'Agency, monthly'],
      ['Ends', 'Mon 7 Dec'],
    ]);
  });

  it('on a trial with no card: when it ends, and no card', () => {
    expect(rows(home().plan)).toEqual([
      ['Plan', 'Pro, trial'],
      ['Ends', 'Sat 7 Nov'],
      ['Card', 'none on file'],
      ['Sites', '4 of 5'],
    ]);
  });

  it('on Free: the plan, its sites and how often they are checked', () => {
    expect(rows(free().plan)).toEqual([
      ['Plan', 'Free'],
      ['Sites', '1 of 1'],
      ['Checks', 'monthly'],
    ]);
  });

  it('past due: no next payment (the last one failed); the owner sees the card', () => {
    const p = settingsView(ch, ACCOUNT_VIEWERS.withheld()).plan;
    expect(rows(p).slice(0, 2)).toEqual([
      ['Plan', 'Agency, monthly'],
      ['Card', 'ending 4242'],
    ]);
  });

  it('a card on file whose digits this reader is not given: no card row, and nothing said of none', () => {
    // As the card-decides tests build it: the digits blanked, the card still on file (CC-37 Q25).
    const d = {
      ...ch,
      accounts: ch.accounts.map((a) => (a.id === NW ? { ...a, card_last4: null } : a)),
      cardsOnFile: [NW],
    };
    const p = settingsView(d, { accountId: NW, now: '2026-10-31T12:00:00Z' }).plan;
    expect(p.facts.rows.map((r) => r.label)).toEqual(['Plan', 'Next payment', 'Sites']);
  });
});
