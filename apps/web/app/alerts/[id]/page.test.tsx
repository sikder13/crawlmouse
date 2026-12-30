/**
 * /alerts/[id] (issue #646): a 404 with V2_MONITORING_UI off before anything is read, the sign-in page
 * when signed out, a 404 for an id the list does not hold, and otherwise the incident.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  viewerRead: 0,
  viewer: { kind: 'signed_out' } as Record<string, unknown>,
  dataset: null as unknown,
  read: [] as { accountId: string; seatId: string }[],
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/v2/account/viewer', () => ({
  loadViewer: async () => {
    h.viewerRead += 1;
    return h.viewer;
  },
}));
vi.mock('@/lib/supabase/server', () => ({ supabaseServer: async () => ({}) }));
vi.mock('@/lib/v2/account/pages', () => ({
  readAccount: async (_s: unknown, accountId: string, seatId: string, now: Date) => {
    h.read.push({ accountId, seatId });
    return { d: h.dataset, viewer: { accountId, seatId, now: now.toISOString() } };
  },
}));

import type { ReactElement } from 'react';
import { AccountStateScreen } from '@/components/v2/screens/account/AccountStateScreen';
import { IncidentScreen } from '@/components/v2/screens/alerts/IncidentScreen';
import { fixture } from '@/lib/v2/fixtures';
import { BOARD_INCIDENT_ID } from '@/lib/fixtures/v2/monitoring-board';
import IncidentPage from './page';

type El = ReactElement<Record<string, unknown>>;
const open = (id = BOARD_INCIDENT_ID) =>
  IncidentPage({ params: Promise.resolve({ id }) }) as Promise<El>;
const BAD = 'a0000000-0000-4000-8000-000000000001';
const OWNER = 'e0000000-0000-4000-8000-000000000001';
const NOT_FOUND = { digest: expect.stringContaining('NEXT_HTTP_ERROR_FALLBACK;404') };

beforeEach(() => {
  h.viewerRead = 0;
  h.viewer = {
    kind: 'viewer',
    viewer: {
      account: { id: BAD, timezone: 'America/Indiana/Indianapolis' },
      seat: { id: OWNER },
      accounts: [{ id: BAD, kind: 'personal', name: null }],
    },
  };
  h.dataset = fixture('bad-site');
  h.read.length = 0;
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(fixture('bad-site').as_of));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('/alerts/[id]', () => {
  it.each([
    ['1', ''],
    ['1', 'true'],
    ['', '1'],
  ])('is a 404 with V2_CHECKS_PUBLIC=%j, V2_MONITORING_UI=%j, before any read', async (v2, ui) => {
    vi.stubEnv('V2_CHECKS_PUBLIC', v2);
    vi.stubEnv('V2_MONITORING_UI', ui);
    await expect(open()).rejects.toMatchObject(NOT_FOUND);
    expect(h.viewerRead).toBe(0);
  });

  it('sends a signed-out caller to sign in, with this page to come back to', async () => {
    vi.stubEnv('V2_MONITORING_UI', '1');
    h.viewer = { kind: 'signed_out' };
    await expect(open()).rejects.toMatchObject({
      digest: expect.stringContaining(`;/login?next=%2Falerts%2F${BOARD_INCIDENT_ID};`),
    });
    expect(h.read).toEqual([]);
  });

  it('a viewer with no account gets that plain state', async () => {
    vi.stubEnv('V2_MONITORING_UI', '1');
    h.viewer = { kind: 'no_account', userId: 'u1' };
    expect((await open()).type).toBe(AccountStateScreen);
    expect(h.read).toEqual([]);
  });

  it('reads the account for the caller’s own seat, and draws the incident the id names', async () => {
    vi.stubEnv('V2_MONITORING_UI', '1');
    const el = (await open()).props.children as El;
    expect(el.type).toBe(IncidentScreen);
    expect(h.read).toEqual([{ accountId: BAD, seatId: OWNER }]);
    expect((el.props.data as { host: string }).host).toBe('example-outfitter.com');
    expect(el.props.notice).toMatchObject({ text: expect.stringMatching(/^Sample data\./) });
  });

  it('is a 404 for an id the list does not hold', async () => {
    vi.stubEnv('V2_MONITORING_UI', '1');
    await expect(open('nope')).rejects.toMatchObject(NOT_FOUND);
  });
});
