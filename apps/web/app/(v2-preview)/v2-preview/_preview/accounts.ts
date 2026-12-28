/**
 * Who reads each account-screen preview, and when. The fixtures are the contract's and are not
 * edited (D2); where one has no account to read it as, the stand-in account is defined here, in
 * the open, and the spec lists it.
 */
import type { Account } from '@crawlmouse/types/v2';
import { NO_EXTRAS, contractLimits } from '../../../../lib/entitlement-v2';
import { fixture } from '../../../../lib/v2/fixtures';
import { firstRunNow, viewAt, type Viewer } from '../../../../lib/v2/view/account';
import {
  accountShellView,
  type ShellView,
  type SwitcherAccount,
} from '../../../../lib/v2/view/account-shell';
import { dashboardView, type EarlierAudit } from '../../../../lib/v2/view/dashboard';
import { sitePage, siteView, type FirstCheckView } from '../../../../lib/v2/view/site';
import type { FixtureDataset } from '@crawlmouse/types/v2';

/** example-outfitter.com's owner, on day 9 of the Pro trial (bad-site). */
export const BAD_ACCOUNT_ID = 'a0000000-0000-4000-8000-000000000001';
/** Northwind Digital: Agency, an invoice failed on 1 Nov, inside the 7-day grace (challenged-site). */
export const NORTHWIND_ACCOUNT_ID = 'a0000000-0000-4000-8000-0000000000c9';

const clean = fixture('clean-site');
const cleanSite = clean.sites[0]!;

/**
 * A stand-in account for clean-site, whose one site is an unkept audit (`account_id` null): a Free
 * account that has never had a trial, so the dashboard shows the one-time "Start 14 days of Pro"
 * offer (H5). Not a fixture record; nothing outside the previews reads it.
 */
export const STAND_IN_FREE_ACCOUNT: Account = {
  id: 'a0000000-0000-4000-8000-0000000000f1',
  email: 'owner@trailhead.example',
  name: null,
  state: 'free',
  state_history: [{ state: 'free', since: cleanSite.created_at }],
  trial_ends_at: null,
  card_last4: null,
  renews_at: null,
  billing_period_months: null,
  timezone: 'UTC',
  limits: contractLimits('free', NO_EXTRAS),
  email_prefs: { change_notes: true, trial_reminder: true },
  integrations: [],
  api_keys: [],
  branding: null,
  agency_trial_consent: null,
};

/** clean-site at its as_of, read by the stand-in account holding its one audit. */
export const CLEAN_VIEWER: Viewer = {
  accountId: STAND_IN_FREE_ACCOUNT.id,
  account: STAND_IN_FREE_ACCOUNT,
  adopt: [cleanSite.id],
  now: clean.as_of,
};

/** The account screens' viewers, by preview. */
export const ACCOUNT_VIEWERS = {
  /** Day 0: when the account begins, seven minutes after its first audit finished (Q9). */
  day0: (): Viewer => {
    const d = fixture('bad-site');
    return { accountId: BAD_ACCOUNT_ID, now: firstRunNow(d, { accountId: BAD_ACCOUNT_ID }) };
  },
  home: (): Viewer => ({ accountId: BAD_ACCOUNT_ID, now: fixture('bad-site').as_of }),
  clean: (): Viewer => CLEAN_VIEWER,
  withheld: (): Viewer => ({
    accountId: NORTHWIND_ACCOUNT_ID,
    now: fixture('challenged-site').as_of,
  }),
};

/** The fixture each viewer reads. */
export const DATASET = {
  day0: 'bad-site',
  home: 'bad-site',
  clean: 'clean-site',
  withheld: 'challenged-site',
} as const satisfies Record<keyof typeof ACCOUNT_VIEWERS, string>;

/** The account frame each preview renders: the rail, its trial card and theme. */
export function shellPreview(name: keyof typeof ACCOUNT_VIEWERS) {
  return accountShellView(viewAt(fixture(DATASET[name]), ACCOUNT_VIEWERS[name]()), 'Sites', {
    role: 'owner',
  });
}

/** The dashboard each preview renders. */
export const dashboardPreview = (name: keyof typeof ACCOUNT_VIEWERS) =>
  dashboardView(fixture(DATASET[name]), ACCOUNT_VIEWERS[name]());

/**
 * The site each site preview opens. On bad-site and clean-site it is the account's primary site
 * (example-outfitter.com, the clean site). On challenged-site it is granitepeak.example, the site
 * whose AI readability is withheld; the primary site there is harborlight.example, made a day earlier.
 */
export const SITE_OF = {
  home: '50000000-0000-4000-8000-000000000001',
  clean: cleanSite.id,
  withheld: '50000000-0000-4000-8000-0000000000c9',
} as const;

/** The site page while a re-check runs: bad-site at 20:03Z on 28 Oct, Fix 2's re-check under way. */
export const SITE_RUNNING_VIEWER = (): Viewer => ({
  accountId: BAD_ACCOUNT_ID,
  now: '2026-10-28T20:03:00Z',
});
export const siteRunningPreview = () =>
  siteView(fixture('bad-site'), SITE_RUNNING_VIEWER(), SITE_OF.home);
export const siteRunningShell = () =>
  accountShellView(viewAt(fixture('bad-site'), SITE_RUNNING_VIEWER()), 'Sites', { role: 'owner' });

/** The site page each preview renders. */
export const sitePreview = (name: keyof typeof SITE_OF) =>
  siteView(fixture(DATASET[name]), ACCOUNT_VIEWERS[name](), SITE_OF[name]);

/** A deploy hook address of the right shape whose signature is made up: no route accepts it. */
export const PREVIEW_DEPLOY_HOOK =
  'https://crawlmouse.com/api/hooks/deploy/50000000-0000-4000-8000-000000000005.preview-only-not-a-real-signatur';

/** The bad site's page with its staging site's deploy hook, which only a signing server draws. */
export const siteHookPreview = () =>
  siteView(fixture(DATASET.home), ACCOUNT_VIEWERS.home(), SITE_OF.home, undefined, {
    deployHookUrl: PREVIEW_DEPLOY_HOOK,
  });

/** The bad site's page as if it had 3,112 fixes: folded, or the second page of them. */
export function sitePagedPreview(show: 'folded' | 'page') {
  const d = fixture(DATASET.home);
  const own = d.fixes
    .filter((f) => f.site_id === SITE_OF.home && f.rank !== null)
    .sort((a, b) => a.rank! - b.rank!);
  const read = Array.from({ length: 100 }, (_, i) => ({
    ...(own[i] ?? { ...own.at(-1)!, id: `preview-fix-${i + 1}`, number: i + 1 }),
    rank: i + 1,
  }));
  return siteView(
    {
      ...d,
      fixes: [...d.fixes.filter((f) => !own.includes(f)), ...read],
      fixesLeftOut: { [SITE_OF.home]: { live: 3112, proven: false } },
    },
    ACCOUNT_VIEWERS.home(),
    SITE_OF.home,
    undefined,
    show === 'page' ? { allFixes: true, fixPage: 2 } : {},
  );
}

/** Each account-screen preview: the screen it renders and the viewer who reads it. */
export const ACCOUNT_PREVIEWS = {
  '/v2-preview/screens/dashboard/day0': { screen: 'dashboard', viewer: 'day0' },
  '/v2-preview/screens/dashboard': { screen: 'dashboard', viewer: 'home' },
  '/v2-preview/screens/dashboard/clean': { screen: 'dashboard', viewer: 'clean' },
  '/v2-preview/screens/dashboard/withheld': { screen: 'dashboard', viewer: 'withheld' },
  '/v2-preview/screens/site': { screen: 'site', viewer: 'home' },
  '/v2-preview/screens/site/clean': { screen: 'site', viewer: 'clean' },
  '/v2-preview/screens/site/withheld': { screen: 'site', viewer: 'withheld' },
} as const satisfies Record<
  string,
  { screen: 'dashboard' | 'site'; viewer: keyof typeof ACCOUNT_VIEWERS }
>;

// ── States a live account reaches that the fixtures hold no moment of (CC-26b D8, R22) ─────────

/** bad-site's account with every site record taken out: day 0 before a site is added. */
export function noSiteDataset(): FixtureDataset {
  const d = fixture('bad-site');
  return {
    ...d,
    sites: [],
    checks: [],
    page_results: [],
    link_edges: [],
    access_tests: [],
    fixes: [],
    fix_events: [],
    changes: [],
    alert_rules: d.alert_rules.filter((r) => r.site_id === null),
    reports: [],
    usage_events: [],
    withheld: [],
  };
}

// ── Free (b2): stand-in accounts on Free, read from bad-site's records ───────────────────────────

const badAccount = () => fixture('bad-site').accounts.find((a) => a.id === BAD_ACCOUNT_ID)!;

/**
 * bad-site's account on Free from the start, never trialled: a stand-in, not a fixture record. Its
 * dashboard at day 0 is the first check done (free.md screen 7).
 */
export function freeFirstViewer(): Viewer {
  const a = badAccount();
  const d = fixture('bad-site');
  return {
    accountId: BAD_ACCOUNT_ID,
    now: firstRunNow(d, { accountId: BAD_ACCOUNT_ID }),
    account: {
      ...a,
      state: 'free',
      state_history: [{ state: 'free', since: a.state_history[0]!.since }],
      trial_ends_at: null,
      limits: contractLimits('free', NO_EXTRAS),
    },
  };
}

/**
 * bad-site after its trial ended unpaid (free.md screen 1): the account is on Free, the oldest site
 * keeps a monthly check and the others are paused, as the trial's end leaves them
 * (`apply_entitlement_transition`). A stand-in built from the fixture, not a fixture record.
 */
export function freeBackDataset(): FixtureDataset {
  const d = fixture('bad-site');
  const a = badAccount();
  const oldest = '50000000-0000-4000-8000-000000000001';
  return {
    ...d,
    accounts: d.accounts.map((x) =>
      x.id === BAD_ACCOUNT_ID
        ? {
            ...a,
            state: 'free',
            state_history: [...a.state_history, { state: 'free', since: a.trial_ends_at! }],
            limits: contractLimits('free', NO_EXTRAS),
          }
        : x,
    ),
    sites: d.sites.map((s) =>
      s.id === oldest
        ? { ...s, schedule: s.schedule ? { ...s.schedule, cadence: 'monthly' } : s.schedule }
        : s.account_id === BAD_ACCOUNT_ID
          ? { ...s, paused: true }
          : s,
    ),
  };
}

/** Sunday 8 Nov, the day after bad-site's trial ended. */
export const freeBackViewer = (): Viewer => ({
  accountId: BAD_ACCOUNT_ID,
  now: '2026-11-08T15:00:00Z',
});

/**
 * Back on Free with two sites (screen 4): the oldest checked monthly and nahltech.com paused, the
 * other two and the staging copy left out so exactly one site is paused.
 */
export function freePausedDataset(): FixtureDataset {
  const d = freeBackDataset();
  const keep = new Set([
    '50000000-0000-4000-8000-000000000001',
    '50000000-0000-4000-8000-000000000002',
  ]);
  return {
    ...d,
    sites: d.sites.filter((s) => keep.has(s.id)),
    checks: d.checks.filter((c) => keep.has(c.site_id)),
  };
}

/**
 * On Free, never trialled, on Thu 29 Oct 13:00 UTC (screen 3): bad-site's fix re-check of Wed 28 Oct
 * and the manual run of Thu 29 Oct are both inside the rolling 24 hours the cap counts.
 */
export const freeRechecksViewer = (): Viewer => ({
  ...freeFirstViewer(),
  now: '2026-10-29T13:00:00Z',
});

/**
 * Free, never trialled, a few minutes after a fix re-check proved a fix (screen 2): Fix 1, the
 * Cloudflare rule blocking GPTBot and PerplexityBot, marked done at 19:58 UTC on Wed 28 Oct and
 * verified by bad-site's fix re-check of 20:04. Two fix events are added to the fixture; the fix
 * record takes the status its last event gives it. A stand-in, not a fixture record.
 */
export const PROVEN_FIX_ID = 'f0000000-0000-4000-8000-000000000001';
export const PROVEN_CHECK_ID = 'c0000000-0000-4000-8000-000000000004';
export function freeProvenDataset(): FixtureDataset {
  const d = fixture('bad-site');
  return {
    ...d,
    fixes: d.fixes.map((f) =>
      f.id === PROVEN_FIX_ID
        ? { ...f, status: 'verified_resolved', rank: null, last_state: 'not_detected' }
        : f,
    ),
    fix_events: [
      ...d.fix_events,
      {
        id: 'fe000000-0000-4000-8000-0000000000a1',
        fix_id: PROVEN_FIX_ID,
        at: '2026-10-28T19:58:00Z',
        kind: 'marked_done',
        by_seat_id: null,
      },
      {
        id: 'fe000000-0000-4000-8000-0000000000a2',
        fix_id: PROVEN_FIX_ID,
        at: '2026-10-28T20:04:30Z',
        kind: 'verified',
        check_id: PROVEN_CHECK_ID,
      },
    ],
  };
}
export const freeProvenViewer = (): Viewer => ({
  ...freeFirstViewer(),
  now: '2026-10-28T20:10:00Z',
});

/**
 * Free, never trialled, two hours after bad-site's scheduled check of Fri 30 Oct found robots.txt
 * blocking Claude-SearchBot (screen 9): the change, its cause and its fix are the fixture's own.
 */
export const freeChangeViewer = (): Viewer => ({
  ...freeFirstViewer(),
  now: '2026-10-30T12:00:00Z',
});

// ── Issue #619: paid plans, for the plan card's Cancel row and its confirm step ─────────────────

/**
 * A stand-in account that pays for Pro by the month, read over bad-site's sites: the fixture's own
 * account there is on a trial. Not a fixture record; nothing outside the previews reads it.
 */
export const STAND_IN_PRO_ACCOUNT: Account = {
  id: 'a0000000-0000-4000-8000-0000000000f3',
  email: 'owner@example-outfitter.com',
  name: null,
  state: 'pro',
  state_history: [{ state: 'pro', since: '2026-10-25T15:00:00Z' }],
  trial_ends_at: null,
  card_last4: '4242',
  renews_at: '2026-11-25T15:00:00Z',
  billing_period_months: 1,
  timezone: 'America/Indiana/Indianapolis',
  limits: contractLimits('pro', NO_EXTRAS),
  email_prefs: { change_notes: true, trial_reminder: true },
  integrations: [],
  api_keys: [],
  branding: null,
  agency_trial_consent: null,
};

/**
 * A stand-in account that pays for Agency by the month, read over Northwind's sites on
 * challenged-site: Northwind itself is past due there. It has no seat record, so the frame follows
 * the reader's system theme, where Northwind's owner's seat is set to dark. Not a fixture record;
 * nothing outside the previews reads it.
 */
export const STAND_IN_AGENCY_ACCOUNT: Account = {
  ...STAND_IN_PRO_ACCOUNT,
  id: 'a0000000-0000-4000-8000-0000000000f4',
  email: 'owner@fernhill-digital.example',
  name: 'Fernhill Digital',
  state: 'agency',
  state_history: [{ state: 'agency', since: '2026-10-20T15:00:00Z' }],
  renews_at: '2026-11-20T15:00:00Z',
  limits: contractLimits('agency', NO_EXTRAS),
};

/** A stand-in account at its fixture's as_of, holding the sites of the account it stands in for. */
const standInViewer = (d: FixtureDataset, account: Account, holder: string): Viewer => ({
  accountId: account.id,
  account,
  adopt: d.sites.filter((s) => s.account_id === holder).map((s) => s.id),
  now: d.as_of,
});

export const paidProViewer = (): Viewer =>
  standInViewer(fixture(DATASET.home), STAND_IN_PRO_ACCOUNT, BAD_ACCOUNT_ID);
export const paidAgencyViewer = (): Viewer =>
  standInViewer(fixture(DATASET.withheld), STAND_IN_AGENCY_ACCOUNT, NORTHWIND_ACCOUNT_ID);

/** The dashboard of an account with no site, at bad-site's as_of. */
export const noSitePreview = () => dashboardView(noSiteDataset(), ACCOUNT_VIEWERS.home());

/**
 * Two v1 audits of the viewer's own, newest first, as `readEarlierAudits` answers them (CC-36 D5):
 * a stand-in, not a fixture record. One has no grade, as a v1 audit of a client-rendered site has,
 * and one host is audited twice, as v1's re-audit made, so the link-name guard reads repeated hosts.
 */
export const PREVIEW_EARLIER_AUDITS: EarlierAudit[] = [
  {
    id: 'e0000000-0000-4000-8000-000000000003',
    url: 'https://example-outfitter.com/',
    grade: 'B',
    completedAt: '2026-10-19T10:00:00.000Z',
  },
  {
    id: 'e0000000-0000-4000-8000-000000000002',
    url: 'https://example-outfitter.com/',
    grade: 'C',
    completedAt: '2026-10-12T14:20:00.000Z',
  },
  {
    id: 'e0000000-0000-4000-8000-000000000001',
    url: 'https://blog.example-outfitter.com/',
    grade: null,
    completedAt: '2026-06-03T09:05:00.000Z',
  },
];

/** The no-site dashboard of a viewer who used v1: the earlier-audits line, closed as it first shows. */
export const noSiteEarlierPreview = () =>
  dashboardView(noSiteDataset(), ACCOUNT_VIEWERS.home(), undefined, PREVIEW_EARLIER_AUDITS);

/** nahltech.com, bad-site's second site, halfway through its first check. */
export const FIRST_CHECK_SITE = '50000000-0000-4000-8000-000000000002';

export function firstCheckPreview(): FirstCheckView {
  const d = fixture('bad-site');
  const first = d.checks
    .filter((c) => c.site_id === FIRST_CHECK_SITE)
    .sort((a, b) => Date.parse(a.queued_at) - Date.parse(b.queued_at))[0]!;
  const now = new Date((Date.parse(first.started_at!) + Date.parse(first.finished_at!)) / 2);
  const p = sitePage(d, { accountId: BAD_ACCOUNT_ID, now: now.toISOString() }, FIRST_CHECK_SITE);
  if (p.kind !== 'first_check')
    throw new Error('nahltech.com has a result mid-way through its first check');
  return p.first;
}

// ── CC-31: the account switcher, for a person with seats on several accounts ───────────────────

const PERSONAL_SEAT: SwitcherAccount = { id: BAD_ACCOUNT_ID, kind: 'personal', name: null };
const NORTHWIND_SEAT: SwitcherAccount = {
  id: NORTHWIND_ACCOUNT_ID,
  kind: 'agency',
  name: 'Northwind Digital',
};
const KESTREL_SEAT: SwitcherAccount = {
  id: 'a0000000-0000-4000-8000-0000000000ca',
  kind: 'agency',
  name: 'Kestrel Creative',
};
/** Names longer than the rail is wide: the button and the list wrap them onto more lines. */
const LONG_NAME = 'Whitcombe, Okonkwo & Featherstonehaugh Digital Marketing Partners';
const LONG_SEAT: SwitcherAccount = {
  id: 'a0000000-0000-4000-8000-0000000000f2',
  kind: 'agency',
  name: `${LONG_NAME} (Canada)`,
};

/**
 * The frame of a person with several seats. The fixtures hold no person on two accounts, so the
 * seats are stated here: bad-site's owner also on Northwind (`two`) and on Kestrel as well
 * (`three`); and Northwind's owner acting in the agency under a long name, also on a second
 * long-named agency and a personal account with a name (`long`).
 */
export const SWITCHER_PREVIEWS = {
  two: { viewer: 'home', current: 'Sites', accounts: [PERSONAL_SEAT, NORTHWIND_SEAT] },
  three: {
    viewer: 'home',
    current: 'Sites',
    accounts: [PERSONAL_SEAT, NORTHWIND_SEAT, KESTREL_SEAT],
  },
  long: {
    viewer: 'withheld',
    current: 'Clients',
    accounts: [
      { ...PERSONAL_SEAT, name: 'Alex' },
      { ...NORTHWIND_SEAT, name: LONG_NAME },
      LONG_SEAT,
    ],
  },
} as const satisfies Record<
  string,
  {
    viewer: keyof typeof ACCOUNT_VIEWERS;
    current: 'Sites' | 'Clients';
    accounts: SwitcherAccount[];
  }
>;

export function switcherPreview(name: keyof typeof SWITCHER_PREVIEWS): ShellView {
  const p = SWITCHER_PREVIEWS[name];
  return accountShellView(
    viewAt(fixture(DATASET[p.viewer]), ACCOUNT_VIEWERS[p.viewer]()),
    p.current,
    { role: 'owner', accounts: p.accounts },
  );
}
