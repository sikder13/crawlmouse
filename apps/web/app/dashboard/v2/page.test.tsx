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
  alertsRead: [] as string[][],
  alerts: new Map<string, unknown>(),
  earlierRead: [] as { userId: string; now: Date }[],
  earlier: [] as unknown[],
  earlierFails: false,
  slackLast4: null as string | null,
  slackFails: false,
  reported: [] as unknown[],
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
vi.mock('@/lib/v2/account/last-alerts', () => ({
  readLastAlerts: async (_session: unknown, ids: readonly string[]) => {
    h.alertsRead.push([...ids]);
    return h.alerts;
  },
}));
vi.mock('./earlier-audits', () => ({
  readEarlierAudits: async (_admin: unknown, userId: string, now: Date) => {
    h.earlierRead.push({ userId, now });
    if (h.earlierFails) throw new Error('earlier audits: read failed: down');
    return h.earlier;
  },
}));
vi.mock('@/lib/v2/account/alert-rules', () => ({
  supabaseAlertRulePorts: () => ({
    slackLast4: async () => {
      if (h.slackFails) throw new Error('account_slack_last4 failed: down');
      return h.slackLast4;
    },
  }),
}));
vi.mock('@sentry/nextjs', () => ({
  captureException: (e: unknown) => void h.reported.push(e),
}));
vi.mock('@/lib/v2/account/pages', () => ({
  readAccount: async (_s: unknown, accountId: string, seatId: string, now: Date) => ({
    d: h.dataset,
    viewer: { accountId, seatId, now: now.toISOString() },
  }),
}));

import type { ReactElement } from 'react';
import { AccountStateScreen } from '@/components/v2/screens/account/AccountStateScreen';
import { DashboardScreen } from '@/components/v2/screens/dashboard/DashboardScreen';
import { gateMessage } from '@/lib/v2/agency/gates';
import { fixture } from '@/lib/v2/fixtures';
import { noSiteDataset } from '../../(v2-preview)/v2-preview/_preview/accounts';
import V2Dashboard from './page';

type El = ReactElement<{ state?: string; data?: { firstRun: boolean; header: { title: string } } }>;
const render = (search: Record<string, string> = {}) =>
  V2Dashboard({ searchParams: Promise.resolve(search) }) as Promise<El>;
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
  h.alertsRead = [];
  h.alerts = new Map();
  h.earlierRead = [];
  h.earlier = [];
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
    const day0 = (await render()).props as unknown as { children: El };
    expect(day0.children.type).toBe(DashboardScreen);
    expect(day0.children.props.data!.header.title).toBe('Add the site to watch');
    h.dataset = fixture('bad-site');
    const home = (await render()).props as unknown as { children: El };
    expect(home.children.props.data!.firstRun).toBe(false);
  });

  it('a person with one seat has no switcher; with a second seat the rail offers the other account', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    const owner = fixture('bad-site').seats[0]!.id;
    h.dataset = fixture('bad-site');
    type Framed = { children: ReactElement<{ data: { shell: { switcher: unknown } } }> };
    const switcher = async () =>
      ((await render()).props as unknown as Framed).children.props.data.shell.switcher;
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
    type Noticed = { children: ReactElement<{ notice: { code: string; text: string } | null }> };
    const notice = async (tier: string) => {
      const v = viewerOn(BAD, owner);
      h.viewer = { ...v, viewer: { ...v.viewer, tier } };
      const el = await render({ notice: 'upgrade_required' });
      return (el.props as unknown as Noticed).children.props.notice?.text;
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
    const el = await render()
      .then(
        (r) =>
          r.props as unknown as {
            children: ReactElement<{ data: { header: { line: string } } }>;
          },
      )
      .finally(() => vi.useRealTimers());
    expect(h.nextRead).toEqual([bad.sites.map((s) => s.id)]);
    expect(el.children.props.data.header.line).toContain('next check Fri 13 Nov around 06:37');
  });

  it.each(['free', 'pro'])(
    'on %s, passes each site’s last alert to its monitoring status (issue #525)',
    async (tier) => {
      vi.stubEnv('V2_CHECKS_PUBLIC', '1');
      const bad = fixture('bad-site');
      const v = viewerOn(BAD, bad.seats[0]!.id);
      h.viewer = { ...v, viewer: { ...v.viewer, tier } };
      h.dataset = bad;
      const site = bad.sites[0]!.id;
      h.alerts = new Map([
        [
          site,
          { at: '2026-10-30T10:03:00.000Z', channels: [{ channel: 'slack', outcome: 'sent' }] },
        ],
      ]);
      type Monitored = {
        children: ReactElement<{
          data: { monitoring: { key: string; alert: { value: string | null } }[] };
        }>;
      };
      const el = (await render()).props as unknown as Monitored;
      expect(h.alertsRead).toEqual([bad.sites.map((s) => s.id)]);
      const rows = el.children.props.data.monitoring;
      expect(rows).toHaveLength(bad.sites.length);
      expect(rows.find((r) => r.key === site)!.alert.value).toMatch(/^Fri 30 Oct /);
      expect(rows.filter((r) => r.key !== site).map((r) => r.alert.value)).toEqual(
        rows.slice(1).map(() => null),
      );
    },
  );

  it('reads the earlier audits of the signed-in viewer’s own user id, not the account owner’s (CC-36 D5)', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    const bad = fixture('bad-site');
    // The id readViewer gives the signed-in caller; the account and seat ids are other values.
    const v = viewerOn(BAD, bad.seats[0]!.id);
    h.viewer = { ...v, viewer: { ...v.viewer, userId: 'u-member-viewer' } };
    h.dataset = bad;
    type Earlier = { children: ReactElement<{ data: { earlier: { rows: unknown[] } | null } }> };
    h.earlier = [
      {
        id: 'e0000000-0000-4000-8000-000000000001',
        url: 'https://shop.example/',
        grade: 'B',
        completedAt: '2026-10-01T12:00:00.000Z',
      },
    ];
    const el = (await render()).props as unknown as Earlier;
    expect(h.earlierRead.map((r) => r.userId)).toEqual(['u-member-viewer']);
    expect(el.children.props.data.earlier?.rows).toHaveLength(1);
    h.earlier = [];
    const none = (await render()).props as unknown as Earlier;
    expect(none.children.props.data.earlier).toBeNull();
  });

  it('a failed earlier-audits read is reported and leaves the line out; the dashboard still renders', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    const bad = fixture('bad-site');
    h.viewer = viewerOn(BAD, bad.seats[0]!.id);
    h.dataset = bad;
    h.earlierFails = true;
    type Earlier = { children: ReactElement<{ data: { earlier: unknown } }> };
    const el = (await render()).props as unknown as Earlier;
    expect(el.children.props.data.earlier).toBeNull();
    expect(h.reported).toHaveLength(1);
  });

  it('reads whether Slack is set into the set-up list; a failed read is reported and taken as not set', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    const bad = fixture('bad-site');
    h.viewer = viewerOn(BAD, bad.seats[0]!.id);
    // As a live account reads: no table records a connection.
    h.dataset = { ...bad, accounts: bad.accounts.map((a) => ({ ...a, integrations: [] })) };
    // The fixture's trial, which a Pro set-up list needs, is live at its own as_of.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(bad.as_of));
    onTestFinished(() => void vi.useRealTimers());
    type Setup = {
      children: ReactElement<{ data: { setup: { items: { key: string; done: boolean }[] } } }>;
    };
    const slackDone = async () =>
      ((await render()).props as unknown as Setup).children.props.data.setup.items.find(
        (i) => i.key === 'slack',
      )!.done;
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
  });
});
