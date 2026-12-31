/**
 * /dashboard behind V2_CHECKS_PUBLIC (CC-26b D1, R14). v1's page is main's file byte for byte and
 * imports nothing of v2; with the flag on the middleware rewrites /dashboard to this page
 * (`middleware.test.ts`, "the v2 rewrites (owner ruling Q17)"). This page is a 404 with the flag off,
 * and when the request did not come through that rewrite.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

const h = vi.hoisted(() => ({
  viewerRead: 0,
  rewritten: true,
  viewer: { kind: 'signed_out' } as Record<string, unknown>,
  dataset: null as unknown,
  nextRead: [] as string[][],
  nextAt: null as string | null,
  earlierRead: [] as { userId: string; now: Date }[],
  earlier: [] as unknown[],
  earlierFails: false,
  slackLast4: null as string | null,
  slackFails: false,
  reported: [] as unknown[],
  started: [] as string[],
  monitoringRead: [] as { userId: string; sites: string[] }[],
  /** The caller's session does not return the account. */
  accountFails: false,
  /** What each read under the first screen waits for: the last records, Slack and the audits. */
  rest: Promise.resolve() as Promise<void>,
  slackWait: Promise.resolve() as Promise<void>,
  earlierWait: Promise.resolve() as Promise<void>,
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/v2/rewrite-target', () => ({ reachedByRewrite: async () => h.rewritten }));
vi.mock('@/lib/v2/account/viewer', () => ({
  loadViewer: async () => {
    h.viewerRead += 1;
    return h.viewer;
  },
}));
vi.mock('@/lib/supabase/server', () => ({ supabaseServer: async () => ({}) }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({}) }));
vi.mock('@/lib/v2/account/sites-store', () => ({
  readNextChecks: async (_admin: unknown, ids: readonly string[]) => {
    h.nextRead.push([...ids]);
    return new Map(ids.map((id) => [id, h.nextAt]));
  },
}));
vi.mock('./earlier-audits', () => ({
  readEarlierAudits: async (_admin: unknown, userId: string, now: Date) => {
    h.earlierRead.push({ userId, now });
    await h.earlierWait;
    if (h.earlierFails) throw new Error('earlier audits: read failed: down');
    return h.earlier;
  },
}));
vi.mock('@/lib/v2/account/alert-rules', () => ({
  supabaseAlertRulePorts: () => ({
    slackLast4: async () => {
      await h.slackWait;
      if (h.slackFails) throw new Error('account_slack_last4 failed: down');
      return h.slackLast4;
    },
  }),
}));
vi.mock('@sentry/nextjs', () => ({
  captureException: (e: unknown) => void h.reported.push(e),
}));
vi.mock('@/lib/v2/account/monitoring-status', () => ({
  readMonitoringStatus: async (
    _s: unknown,
    who: { userId: string },
    sites: readonly { id: string }[],
  ) => {
    h.monitoringRead.push({ userId: who.userId, sites: sites.map((s) => s.id) });
    return null;
  },
}));
vi.mock('@/lib/v2/account/pages', () => ({
  // The dataset in the parts `startAccountDataset` hands over; the last of them waits for `h.rest`.
  startAccount: (_s: unknown, accountId: string, seatId: string, now: Date) => {
    const d = h.dataset as AccountDataset;
    h.started.push(accountId);
    const { accountFails, rest } = h;
    const part = <T,>(value: () => T): Promise<T> =>
      held(
        (async () => {
          if (accountFails) throw new Error(`loadAccountDataset: no account ${accountId}`);
          return value();
        })(),
      );
    return {
      load: {
        siteIds: part(() => d.sites.map((s) => s.id)),
        sites: part(() => d.sites),
        first: part(() => ({ ...d, fixes: [], fix_events: [], alert_rules: [], reports: [] })),
        whole: held(part(() => d).then((whole) => rest.then(() => whole))),
      },
      viewer: { accountId, seatId, now: now.toISOString() },
    };
  },
}));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: () => undefined, push: () => undefined }),
  usePathname: () => '/dashboard',
}));

import { PassThrough } from 'node:stream';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToPipeableStream, renderToStaticMarkup } from 'react-dom/server';
import { settled } from '@/__tests__/helpers/settled';
import { AccountStateScreen } from '@/components/v2/screens/account/AccountStateScreen';
import { LiveActions } from '@/components/v2/screens/account/LiveActions';
import {
  DashboardFirstScreen,
  DashboardScreen,
  LowerSections,
} from '@/components/v2/screens/dashboard/DashboardScreen';
import { ProDashboardScreen } from '@/components/v2/screens/dashboard-pro/ProDashboardScreen';
import { held } from '@/lib/v2/account/dataset';
import { gateMessage } from '@/lib/v2/agency/gates';
import { shownFeatures } from '@/lib/feature-switch';
import { fixture } from '@/lib/v2/fixtures';
import type { AccountDataset } from '@/lib/v2/view/account';
import { withSwitcher } from '@/lib/v2/view/account-shell';
import { dashboardView, type DashboardView, type EarlierAudit } from '@/lib/v2/view/dashboard';
import { proDashboardView } from '@/lib/v2/view/dashboard-pro';
import { withSlackConnected } from '@/lib/v2/view/integrations';
import type { NextChecks } from '@/lib/v2/view/site';
import {
  ACCOUNT_VIEWERS,
  NORTHWIND_ACCOUNT_ID,
  PREVIEW_EARLIER_AUDITS,
  freeBackDataset,
  freeBackViewer,
  noSiteDataset,
} from '../../(v2-preview)/v2-preview/_preview/accounts';
import V2Dashboard from './page';

type El = ReactElement<{ state?: string; children?: ReactNode }>;
const render = (search: Record<string, string> = {}) =>
  V2Dashboard({ searchParams: Promise.resolve(search) }) as Promise<El>;

/** The props of the first element of `type` in the tree, any prop that holds elements included. */
function propsOf(tree: unknown, type: unknown): Record<string, unknown> | null {
  if (Array.isArray(tree)) {
    for (const child of tree) {
      const found = propsOf(child, type);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement(tree)) return null;
  const el = tree as ReactElement<Record<string, unknown>>;
  if (el.type === type) return el.props;
  for (const value of Object.values(el.props)) {
    const found = propsOf(value, type);
    if (found) return found;
  }
  return null;
}
/**
 * What the dashboard is drawn from, once everything it streams has arrived: the view of its first
 * screen, the view of the sections under it (Free's is one view, sent whole), and the notice.
 */
async function drawn(search: Record<string, string> = {}) {
  const tree = await settled(await render(search));
  const top = propsOf(tree, DashboardFirstScreen) ?? propsOf(tree, DashboardScreen)!;
  return {
    top: top.data as DashboardView,
    lower: (propsOf(tree, LowerSections) ?? top).data as DashboardView,
    notice: top.notice as { code: string; text: string } | null,
  };
}
/** The clock at the bad site's own time, while its account's trial runs. */
const atFixtureTime = () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(fixture('bad-site').as_of));
  onTestFinished(() => void vi.useRealTimers());
};
const BAD = 'a0000000-0000-4000-8000-000000000001';
const SUMMIT = { id: 'a0000000-0000-4000-8000-0000000000aa', kind: 'agency', name: 'Summit' };
const viewerOn = (
  accountId: string,
  seatId: string,
  timezone = 'UTC',
  others: (typeof SUMMIT)[] = [],
) => ({
  kind: 'viewer',
  viewer: {
    account: { id: accountId, timezone },
    seat: { id: seatId },
    accounts: [{ id: accountId, kind: 'personal', name: null }, ...others],
  },
});

const HERE = join(process.cwd(), 'app', 'dashboard');

/** sha256 of apps/web/app/dashboard/page.tsx on origin/main 607bb19a. */
const MAIN_SHA256 = '3c564084adaf59952d38a962ecd91a3ac87f54c710f482d4b3c084e2df4e4ce0';

beforeEach(() => {
  h.viewerRead = 0;
  h.earlierFails = false;
  h.slackLast4 = null;
  h.slackFails = false;
  h.reported = [];
  h.rewritten = true;
  h.viewer = { kind: 'signed_out' };
  h.dataset = null;
  h.nextRead = [];
  h.nextAt = null;
  h.earlierRead = [];
  h.earlier = [];
  h.started = [];
  h.monitoringRead = [];
  h.accountFails = false;
  h.rest = h.slackWait = h.earlierWait = Promise.resolve();
});
afterEach(() => vi.unstubAllEnvs());

describe('v1 /dashboard', () => {
  it('is main’s file, byte for byte', () => {
    const source = readFileSync(join(HERE, 'page.tsx'));
    expect(createHash('sha256').update(source).digest('hex')).toBe(MAIN_SHA256);
  });
});

describe('/dashboard/v2', () => {
  it.each(['', 'true'])('is a 404 with V2_CHECKS_PUBLIC=%j, before any read', async (flag) => {
    vi.stubEnv('V2_CHECKS_PUBLIC', flag);
    await expect(V2Dashboard({ searchParams: Promise.resolve({}) })).rejects.toMatchObject({
      digest: expect.stringContaining('NEXT_HTTP_ERROR_FALLBACK;404'),
    });
    expect(h.viewerRead).toBe(0);
  });

  it('with the flag on but not reached through the rewrite, is a 404 before any read', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    h.rewritten = false;
    await expect(render()).rejects.toMatchObject({
      digest: expect.stringContaining('NEXT_HTTP_ERROR_FALLBACK;404'),
    });
    expect(h.viewerRead).toBe(0);
  });

  it.each(['no_account', 'ambiguous'])('a %s viewer gets that plain state', async (kind) => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    h.viewer = { kind, userId: 'u1' };
    const el = await render();
    expect(el.type).toBe(AccountStateScreen);
    expect(el.props.state).toBe(kind);
  });

  it('a viewer reads their account: day 0 with no site, the home with sites', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    const owner = fixture('bad-site').seats[0]!.id;
    h.viewer = viewerOn(BAD, owner, 'America/Indiana/Indianapolis');
    h.dataset = noSiteDataset();
    const day0 = await drawn();
    expect(day0.top.header.title).toBe('Add the site to watch');
    expect(day0.lower.sites.add).not.toBeNull();
    h.dataset = fixture('bad-site');
    const home = await drawn();
    expect(home.top.firstRun).toBe(false);
    expect(home.lower.firstRun).toBe(false);
  });

  it('a person with one seat has no switcher; with a second seat the rail offers the other account', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    const owner = fixture('bad-site').seats[0]!.id;
    h.dataset = fixture('bad-site');
    const switcher = async () => (await drawn()).top.shell.switcher;
    h.viewer = viewerOn(BAD, owner);
    expect(await switcher()).toBeNull();
    h.viewer = viewerOn(BAD, owner, 'UTC', [SUMMIT]);
    expect(await switcher()).toMatchObject({
      current: 'Personal account',
      visiting: null,
      others: [{ label: 'Summit', href: '/api/seats/switch', fields: { accountId: SUMMIT.id } }],
    });
  });

  it('a refused add is told the sites the plan keeps and the plan that lifts it, from the gate messages', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    const owner = fixture('bad-site').seats[0]!.id;
    h.dataset = fixture('bad-site');
    const notice = async (tier: string) => {
      const v = viewerOn(BAD, owner);
      h.viewer = { ...v, viewer: { ...v.viewer, tier } };
      return (await drawn({ notice: 'upgrade_required' })).notice?.text;
    };
    expect(await notice('free')).toBe(gateMessage('sites', 'free'));
    expect(await notice('pro')).toBe(gateMessage('sites', 'pro'));
  });

  it('shows the first site’s next check from sites.next_check_at (CC-28 D8)', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    const bad = fixture('bad-site');
    h.viewer = viewerOn(BAD, bad.seats[0]!.id, 'America/Indiana/Indianapolis');
    h.dataset = bad;
    h.nextAt = '2026-11-13T11:37:00.000Z';
    // The page reads the clock (`new Date()`): held before the next check, so the test does not
    // expire once that moment has passed.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-13T09:00:00.000Z'));
    const { top } = await drawn().finally(() => vi.useRealTimers());
    expect(h.nextRead).toEqual([bad.sites.map((s) => s.id)]);
    expect(top.header.line).toContain('next check Fri 13 Nov around 06:37');
  });

  it('reads the earlier audits of the signed-in viewer’s own user id, not the account owner’s (CC-36 D5)', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    const bad = fixture('bad-site');
    // Free's body has no earlier-audits line: read while the trial runs.
    atFixtureTime();
    // The id readViewer gives the signed-in caller; the account and seat ids are other values.
    const v = viewerOn(BAD, bad.seats[0]!.id);
    h.viewer = { ...v, viewer: { ...v.viewer, userId: 'u-member-viewer' } };
    h.dataset = bad;
    h.earlier = [
      {
        id: 'e0000000-0000-4000-8000-000000000001',
        url: 'https://shop.example/',
        grade: 'B',
        completedAt: '2026-10-01T12:00:00.000Z',
      },
    ];
    const { lower } = await drawn();
    expect(h.earlierRead.map((r) => r.userId)).toEqual(['u-member-viewer']);
    expect(lower.earlier?.rows).toHaveLength(1);
    h.earlier = [];
    expect((await drawn()).lower.earlier).toBeNull();
  });

  it('a failed earlier-audits read is reported and leaves the line out; the dashboard still renders', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    const bad = fixture('bad-site');
    h.viewer = viewerOn(BAD, bad.seats[0]!.id);
    h.dataset = bad;
    h.earlierFails = true;
    atFixtureTime();
    expect((await drawn()).lower.earlier).toBeNull();
    expect(h.reported).toHaveLength(1);
  });

  it('reads whether Slack is set into the set-up list; a failed read is reported and taken as not set', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    const bad = fixture('bad-site');
    h.viewer = viewerOn(BAD, bad.seats[0]!.id);
    // As a live account reads: no table records a connection.
    h.dataset = { ...bad, accounts: bad.accounts.map((a) => ({ ...a, integrations: [] })) };
    // The fixture's trial, which a Pro set-up list needs, is live at its own as_of.
    atFixtureTime();
    const slackDone = async () =>
      (await drawn()).lower.setup!.items.find((i) => i.key === 'slack')!.done;
    h.slackLast4 = 'WXYZ';
    expect(await slackDone()).toBe(true);
    h.slackLast4 = null;
    expect(await slackDone()).toBe(false);
    h.slackFails = true;
    expect(await slackDone()).toBe(false);
    expect(h.reported).toHaveLength(1);
  });

  it.each(['no_account', 'ambiguous'])('a %s viewer reads no earlier audits', async (kind) => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    h.viewer = { kind, userId: 'u1' };
    await render();
    expect(h.earlierRead).toEqual([]);
  });

  it('with the flag on, reads the viewer: signed out goes to /login, and back to /dashboard after', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    await expect(V2Dashboard({ searchParams: Promise.resolve({}) })).rejects.toMatchObject({
      digest: expect.stringContaining(';/login?next=%2Fdashboard;'),
    });
    expect(h.viewerRead).toBe(1);
    // Nothing of an account, and nothing keyed on a user, is begun for a caller not signed in.
    expect([h.started, h.nextRead, h.earlierRead, h.monitoringRead]).toEqual([[], [], [], []]);
  });
});

/** A plan's account in a fixture, with its page's view model as one read of every record gives it. */
interface Plan {
  d: AccountDataset;
  accountId: string;
  now: string;
  tier: 'free' | 'pro' | 'agency';
  kind: 'personal' | 'agency';
}
const BAD_NOW = fixture('bad-site').as_of;
const PLANS: Record<string, () => Plan> = {
  Agency: () => ({
    d: fixture('challenged-site'),
    accountId: NORTHWIND_ACCOUNT_ID,
    now: ACCOUNT_VIEWERS.withheld().now,
    tier: 'agency',
    kind: 'agency',
  }),
  // The day-0 layout, whose header names the first fix.
  'an Agency first run': () => ({
    d: fixture('bad-site'),
    accountId: BAD,
    now: ACCOUNT_VIEWERS.day0().now,
    tier: 'agency',
    kind: 'agency',
  }),
  'no site': () => ({
    d: noSiteDataset(),
    accountId: BAD,
    now: BAD_NOW,
    tier: 'agency',
    kind: 'agency',
  }),
  Pro: () => ({
    d: fixture('bad-site'),
    accountId: BAD,
    now: BAD_NOW,
    tier: 'pro',
    kind: 'personal',
  }),
  Free: () => ({
    d: freeBackDataset(),
    accountId: BAD,
    now: freeBackViewer().now,
    tier: 'free',
    kind: 'personal',
  }),
};

describe('the first screen, and what is streamed under it (issue #773)', () => {
  const seatOf = (p: Plan) =>
    p.d.seats.find((s) => s.account_id === p.accountId && s.role === 'owner')!;
  /** The plan's owner signed in, at the fixture's time. */
  const signIn = (p: Plan) => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(p.now));
    onTestFinished(() => void vi.useRealTimers());
    h.dataset = p.d;
    h.viewer = {
      kind: 'viewer',
      viewer: {
        account: { id: p.accountId, timezone: 'UTC', kind: p.kind },
        seat: { id: seatOf(p).id, role: 'owner' },
        accounts: [{ id: p.accountId, kind: p.kind, name: null }],
        tier: p.tier,
        userId: 'u1',
      },
    };
  };
  /** The page's document as it was drawn before: every record read, then one screen. */
  const before = (p: Plan, slack: boolean, earlier: EarlierAudit[]): string => {
    const viewer = {
      accountId: p.accountId,
      seatId: seatOf(p).id,
      now: new Date(p.now).toISOString(),
    };
    const next: NextChecks = new Map(p.d.sites.map((s) => [s.id, h.nextAt]));
    const accounts = [{ id: p.accountId, kind: p.kind, name: null }];
    return renderToStaticMarkup(
      <LiveActions>
        {p.tier === 'pro' ? (
          <ProDashboardScreen
            data={withSwitcher(proDashboardView(p.d, viewer, next, 'owner'), accounts, p.accountId)}
          />
        ) : (
          <DashboardScreen
            data={withSwitcher(
              dashboardView(
                withSlackConnected(p.d, p.accountId, slack),
                viewer,
                next,
                earlier,
                shownFeatures(),
              ),
              accounts,
              p.accountId,
            )}
          />
        )}
      </LiveActions>,
    );
  };
  const html = async (el: unknown) => renderToStaticMarkup((await settled(el)) as ReactElement);
  /** Holds these reads under the first screen; the answer lets them go. */
  const hold = (...reads: ('rest' | 'slackWait' | 'earlierWait')[]) => {
    let release = () => {};
    const wait = new Promise<void>((r) => (release = r));
    for (const read of reads) h[read] = wait;
    return () => release();
  };
  /** The document as it is sent: what has been written so far, and all of it once it ends. */
  const send = (el: ReactNode) => {
    const out = new PassThrough();
    const sent = { text: '', errors: [] as unknown[] };
    out.on('data', (chunk: Buffer) => (sent.text += chunk.toString()));
    const stream = renderToPipeableStream(el, {
      onShellReady: () => void stream.pipe(out),
      onError: (e) => void sent.errors.push(e),
    });
    return { sent, ended: new Promise<void>((r) => out.on('end', () => r())) };
  };
  const turns = async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  };

  it.each(Object.keys(PLANS))('%s: the same document, once all of it has arrived', async (name) => {
    const p = PLANS[name]!();
    signIn(p);
    h.nextAt = '2026-12-01T11:37:00.000Z';
    for (const [last4, earlier] of [
      [null, []],
      ['WXYZ', PREVIEW_EARLIER_AUDITS],
    ] as const) {
      h.slackLast4 = last4;
      h.earlier = [...earlier];
      const page = await html(await render());
      expect(page).toBe(before(p, last4 !== null, [...earlier]));
      expect(page).not.toContain('data-v2-skeleton');
    }
  });

  it('Agency: the first screen is sent before the reads under it have answered', async () => {
    const p = PLANS.Agency!();
    signIn(p);
    h.earlier = PREVIEW_EARLIER_AUDITS;
    const release = hold('rest', 'slackWait', 'earlierWait');
    const { sent, ended } = send(await render());
    await turns();
    const first = sent.text;
    const view = dashboardView(p.d, { accountId: p.accountId, now: p.now });
    expect(first).toContain(view.header.title);
    expect(first).toContain('data-v2-health-value');
    expect(first).toContain('Loading the rest of the dashboard');
    expect(first).not.toContain('Watched sites');
    release();
    await ended;
    const rest = sent.text.slice(first.length);
    expect(rest).toContain('Watched sites');
    expect(rest).toContain('data-v2-earlier-audits');
    expect(sent.errors).toEqual([]);
  });

  it('no site: the add-site action is on the first screen, and only the earlier audits come after', async () => {
    signIn(PLANS['no site']!());
    h.earlier = PREVIEW_EARLIER_AUDITS;
    const release = hold('earlierWait');
    const { sent, ended } = send(await render());
    await turns();
    const first = sent.text;
    expect(first).toContain('data-v2-no-site-add');
    expect(first).toContain('Loading your earlier audits');
    expect(first).not.toContain('data-v2-earlier-audits');
    release();
    await ended;
    expect(sent.text.slice(first.length)).toContain('data-v2-earlier-audits');
    expect(sent.errors).toEqual([]);
  });

  it('an Agency first run: its header names the first fix, and is sent before Slack and the audits', async () => {
    const p = PLANS['an Agency first run']!();
    signIn(p);
    const release = hold('slackWait', 'earlierWait');
    const { sent, ended } = send(await render());
    await turns();
    const first = sent.text;
    expect(first).toContain('Start with the first fix');
    expect(first).toContain('Loading the rest of the dashboard');
    expect(first).not.toContain('Watched sites');
    release();
    await ended;
    expect(sent.text.slice(first.length)).toContain('Watched sites');
  });

  it.each(['Free', 'Pro'])(
    '%s, whose headline needs the fixes, waits for neither Slack nor the earlier audits',
    async (name) => {
      const p = PLANS[name]!();
      signIn(p);
      const release = hold('slackWait', 'earlierWait');
      expect(await html(await render())).toBe(before(p, false, []));
      release();
    },
  );

  it('a failed optional read leaves the dashboard as one with nothing set, and is reported', async () => {
    const p = PLANS.Agency!();
    signIn(p);
    h.slackFails = true;
    h.earlierFails = true;
    expect(await html(await render())).toBe(before(p, false, []));
    expect(h.reported).toHaveLength(2);
  });

  it('a failed read of the records under the first screen is the page’s error, not an empty section', async () => {
    signIn(PLANS.Agency!());
    h.rest = held(Promise.reject(new Error('fixes read failed')));
    const el = await render();
    await expect(settled(el)).rejects.toThrow('fixes read failed');
    const { sent, ended } = send(el);
    await ended;
    expect(sent.errors).toEqual([new Error('fixes read failed')]);
  });

  it('reads the sites the caller’s session returned, and the caller’s own audits, and no more', async () => {
    const p = PLANS.Agency!();
    signIn(p);
    const sites = p.d.sites.map((s) => s.id);
    await html(await render());
    expect(h.started).toEqual([p.accountId]);
    expect(h.nextRead).toEqual([sites]);
    expect(h.monitoringRead).toEqual([{ userId: 'u1', sites }]);
    expect(h.earlierRead.map((r) => r.userId)).toEqual(['u1']);
  });

  it('an account the session does not return is the page’s error, with nothing read of its sites', async () => {
    for (const name of ['Agency', 'Pro', 'Free']) {
      signIn(PLANS[name]!());
      h.accountFails = true;
      await expect(render()).rejects.toThrow('no account');
    }
    expect([h.nextRead, h.monitoringRead]).toEqual([[], []]);
  });
});
