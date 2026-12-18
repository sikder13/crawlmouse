/**
 * POST /api/reports/[slug]/view (CC-29 Q14). The event goes through the real `captureServerEvent`
 * to a stubbed fetch, so what reaches PostHog, and whether anything does, is read where it leaves.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicReportRow } from '@/lib/reports';
import { fixture } from '@/lib/v2/fixtures';
import { buildPublicSnapshot } from '@/lib/v2/reports/build-snapshot';
import { FIRST_AUDIT } from '@/lib/v2/view/segment/test-helpers';

const store = vi.hoisted(() => ({
  row: null as unknown,
  /** The report's account as `public_reports.account_id` holds it. */
  accountId: null as string | null,
  allowed: true,
  buckets: [] as string[],
  reads: 0,
}));
// S-13: the link's control, the signed-in viewer and whether they sit on the report's account.
const ctl = vi.hoisted(() => ({
  control: { state: 'none' } as unknown,
  user: null as { id: string } | null,
  seat: false,
}));
vi.mock('@/lib/v2/reports/share-control', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/v2/reports/share-control')>()),
  supabaseShareControlStore: () => ({ read: async () => ctl.control, write: async () => {} }),
}));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => ({
    auth: { getUser: async () => ({ data: { user: ctl.user }, error: null }) },
  }),
}));
vi.mock('@/lib/reports', () => ({
  getPublicReport: async () => {
    store.reads++;
    return store.row;
  },
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) =>
      table === 'seats'
        ? {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  eq: () => ({
                    limit: async () => ({ data: ctl.seat ? [{ id: 'seat-1' }] : [], error: null }),
                  }),
                }),
              }),
            }),
          }
        : {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { account_id: store.accountId }, error: null }),
              }),
            }),
          },
  }),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async (key: string) => {
    store.buckets.push(key);
    return { allowed: store.allowed, remaining: 0, resetAt: new Date() };
  },
}));

const { POST } = await import('./route');

const MINTED = '2026-11-12T18:00:00.000Z';
const v2 = buildPublicSnapshot(fixture('bad-site'), FIRST_AUDIT['bad-site'], MINTED);

const row = (extra: Partial<PublicReportRow>): PublicReportRow => ({
  domain: 'example-outfitter.com',
  grade: null,
  score: null,
  cms_detected: null,
  orphan_count: null,
  avg_depth: null,
  takedown_requested_at: null,
  created_at: MINTED,
  claimed_at: null,
  listed: false,
  indexable: false,
  hidden_at: null,
  white_label: null,
  ...extra,
});
const v2Row = (extra: Partial<PublicReportRow> = {}) =>
  row({ report_snapshot: v2 as unknown as PublicReportRow['report_snapshot'], ...extra });

const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));

const post = (slug = 'abc123', cookie = 'cm_consent=granted') =>
  POST(
    new Request(`https://crawlmouse.com/api/reports/${slug}/view`, {
      method: 'POST',
      headers: { cookie, 'x-forwarded-for': '9.9.9.9' },
    }),
    { params: Promise.resolve({ slug }) },
  );

/** The events posted to PostHog. */
const sent = () =>
  (fetchMock.mock.calls as unknown as [string, RequestInit][]).map(([, init]) =>
    JSON.parse(String(init.body)),
  );

beforeEach(() => {
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'phc_test');
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  store.row = v2Row();
  store.accountId = null;
  store.allowed = true;
  store.buckets = [];
  store.reads = 0;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('POST /api/reports/[slug]/view', () => {
  it('is a 404 with the flag off, before any bucket, read or event', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    expect((await post()).status).toBe(404);
    expect([store.buckets, store.reads, fetchMock.mock.calls.length]).toEqual([[], 0, 0]);
  });

  it('a live v2 report: 204 and one report_viewed {kind: v2}, keyed by the report', async () => {
    const res = await post();
    expect(res.status).toBe(204);
    expect(store.buckets).toEqual(['report-view:ip:9.9.9.9']);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({
      event: 'report_viewed',
      distinct_id: 'report:abc123',
      properties: { kind: 'v2', $process_person_profile: false },
    });
  });

  it('a live v1 report sends kind v1', async () => {
    store.row = row({ grade: 'B', score: 79 });
    expect((await post()).status).toBe(204);
    expect(sent()[0].properties.kind).toBe('v1');
  });

  it('sends nothing when the visitor declined, or their region needs consent they have not given', async () => {
    expect((await post('abc123', 'cm_consent=denied')).status).toBe(204);
    expect((await post('abc123', 'cm_consent_required=1')).status).toBe(204);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a hidden, taken-down or missing report is a 404 with no event', async () => {
    for (const r of [
      v2Row({ hidden_at: MINTED }),
      v2Row({ takedown_requested_at: MINTED }),
      null,
    ]) {
      store.row = r;
      expect((await post()).status).toBe(404);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a malformed slug is a 404 before any bucket or read', async () => {
    expect((await post('a/b')).status).toBe(404);
    expect((await post('x'.repeat(65))).status).toBe(404);
    expect([store.buckets, store.reads]).toEqual([[], 0]);
  });

  it('over the per-IP limit: 429, no read, no event', async () => {
    store.allowed = false;
    expect((await post()).status).toBe(429);
    expect([store.reads, fetchMock.mock.calls.length]).toEqual([0, 0]);
  });
});

describe("POST /api/reports/[slug]/view: an internal account's report", () => {
  it('is sent marked internal, the account read from public_reports and asked of is_internal_subject', async () => {
    const INTERNAL = 'a1111111-1111-4111-8111-111111111111';
    store.accountId = INTERNAL;
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://db.example.test');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', ['service', 'role', 'sample'].join('-'));
    const asked: string[] = [];
    fetchMock.mockImplementation((async (url: string, init?: RequestInit) => {
      if (String(url).includes('/rest/v1/rpc/is_internal_subject')) {
        const body = JSON.parse(String(init?.body)) as { p_id: string };
        asked.push(body.p_id);
        return new Response(JSON.stringify(body.p_id === INTERNAL), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(null, { status: 200 });
    }) as never);
    const res = await post('internal1');
    expect(res.status).toBe(204);
    expect(asked).toContain(INTERNAL);
    const events = sent().filter((e) => e.event === 'report_viewed');
    expect(events).toHaveLength(1);
    expect(events[0].properties.internal).toBe(true);
    fetchMock.mockImplementation((async () => new Response(null, { status: 200 })) as never);
  });
});

// S-13: a share view (?share=1, from the share page's beacon).
describe('POST /api/reports/[slug]/view?share=1 (S-13)', () => {
  const sharePost = (query = 'share=1', cookie = 'cm_consent=granted', slug = 'abc123') =>
    POST(
      new Request('https://crawlmouse.com/api/reports/' + slug + '/view?' + query, {
        method: 'POST',
        headers: { cookie, 'x-forwarded-for': '9.9.9.9' },
      }),
      { params: Promise.resolve({ slug }) },
    );
  const viewed = () => sent().filter((e) => e.event === 'share_viewed');

  beforeEach(() => {
    ctl.control = { state: 'none' };
    ctl.user = null;
    ctl.seat = false;
    store.accountId = 'acct-1';
  });

  it('a signed-out viewer of an open link: one share_viewed, and the arrival remembered without the slug', async () => {
    const res = await sharePost('share=1&ref=News-Letter');
    expect(res.status).toBe(204);
    expect(viewed()).toHaveLength(1);
    expect(viewed()[0].properties).toMatchObject({
      kind: 'public_link',
      expired: false,
      revoked: false,
      viewer_signed_in: false,
    });
    const cookies = res.headers.getSetCookie();
    expect(cookies).toEqual([
      'cm_share_ref=news-letter.public_link; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax',
    ]);
    for (const e of sent()) expect(JSON.stringify(e.properties)).not.toContain('abc123');
  });

  it('an expired link and a revoked link still record the view, with the flag set', async () => {
    ctl.control = {
      state: 'set',
      control: { expiresAt: new Date(Date.now() - 1000).toISOString(), revokedAt: null },
    };
    expect((await sharePost()).status).toBe(204);
    expect(viewed()).toHaveLength(1);
    expect(viewed()[0].properties).toMatchObject({ expired: true, revoked: false });

    fetchMock.mockClear();
    ctl.control = { state: 'set', control: { expiresAt: null, revokedAt: MINTED } };
    expect((await sharePost()).status).toBe(204);
    expect(viewed()).toHaveLength(1);
    expect(viewed()[0].properties).toMatchObject({ expired: false, revoked: true });
  });

  it('a hidden or taken-down v2 link records the view as revoked, and answers 204 with no data', async () => {
    store.row = v2Row({ hidden_at: MINTED });
    const res = await sharePost();
    expect(res.status).toBe(204);
    expect(await res.text()).toBe('');
    expect(viewed()).toHaveLength(1);
    expect(viewed()[0].properties).toMatchObject({ revoked: true });
  });

  it('the owner, or a seat of the account, opening their own link is not counted as share_viewed', async () => {
    ctl.user = { id: 'u-owner' };
    ctl.seat = true;
    expect((await sharePost()).status).toBe(204);
    expect(viewed()).toHaveLength(0);
  });

  it('a signed-in viewer from another account is counted, as signed in', async () => {
    ctl.user = { id: 'u-other' };
    ctl.seat = false;
    expect((await sharePost()).status).toBe(204);
    expect(viewed()).toHaveLength(1);
    expect(viewed()[0].properties).toMatchObject({ viewer_signed_in: true });
  });

  it('a plain view (no ?share=1) sends no share_viewed and sets no cookie', async () => {
    const res = await post();
    expect(viewed()).toHaveLength(0);
    expect(res.headers.getSetCookie()).toEqual([]);
  });
});
