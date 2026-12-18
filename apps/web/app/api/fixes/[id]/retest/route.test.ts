import type { PGlite } from '@electric-sql/pglite';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// POST /api/fixes/[id]/retest (S-14). The route's guards and lib/v2/account/retest.ts over PGlite
// through the PostgREST stand-in; the re-check request is a fake that records what it is asked, and
// the PostHog payloads are the ones the server sender would post.

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as string | null,
  log: [] as string[],
  asked: [] as unknown[],
  outcome: {
    queued: true,
    checkId: '7a000000-0000-4000-8000-000000000001',
    created: true,
  } as unknown,
  posthog: [] as { event: string; distinct_id: string; properties: Record<string, unknown> }[],
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/analytics-server', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/analytics-server')>();
  return {
    ...real,
    captureServerEvent: (
      cookie: string | null,
      event: Parameters<typeof real.captureServerEvent>[1],
    ) =>
      real.captureServerEvent(cookie, event, async (payload) => {
        h.posthog.push(payload as (typeof h.posthog)[number]);
      }),
  };
});
vi.mock('@/lib/supabase/server', async () => {
  const { clients } = await import('@/lib/v2/account/test-support/fix-world');
  return {
    supabaseServer: async () => {
      h.log.push('supabaseServer');
      return clients(h.db, h.user).session;
    },
  };
});
vi.mock('@/lib/supabase/admin', async () => {
  const { clients } = await import('@/lib/v2/account/test-support/fix-world');
  return {
    supabaseAdmin: () => {
      h.log.push('supabaseAdmin');
      return clients(h.db, null).admin;
    },
  };
});
vi.mock('@/lib/v2/account/sites-store', () => ({
  supabaseRequestRecheck: () => async (req: unknown) => {
    h.log.push('requestRecheck');
    h.asked.push(req);
    return h.outcome;
  },
}));

import { fixWorld, makePro, type FixWorld } from '@/lib/v2/account/test-support/fix-world';
import { POST } from './route';

let fw: FixWorld;
/** Site1's fix seedWorld seeds, which carries a `verified` event: Free's one proof on site1. */
const seededProof = () => fw.w.seeded.site_fixes.find((r) => r.scope === 'site1')!.pk.id as string;
beforeAll(async () => {
  fw = await fixWorld();
  h.db = fw.db;
}, 120_000);
afterAll(async () => {
  await fw?.db.close();
});
beforeEach(async () => {
  process.env.V2_CHECKS_PUBLIC = '1';
  process.env.V2_PIPELINE = '1';
  delete process.env.CRAWL_PAUSED;
  h.log.length = 0;
  h.asked.length = 0;
  h.posthog.length = 0;
  h.user = fw.w.ownerId;
  h.outcome = { queued: true, checkId: '7a000000-0000-4000-8000-000000000001', created: true };
});

const post = (id: string) =>
  POST(
    new Request(`https://crawlmouse.com/api/fixes/${id}/retest`, {
      method: 'POST',
      headers: { origin: 'https://crawlmouse.com', 'content-type': 'application/json' },
      body: '{}',
    }),
    { params: Promise.resolve({ id }) },
  );
const answer = async (res: Response) => [res.status, await res.json()];
const statusOf = async (id: string) =>
  (
    await fw.db.query<{ status: string }>(`select status from public.site_fixes where id = $1`, [
      id,
    ])
  ).rows[0]!.status;
const events = () =>
  h.posthog.filter((p) => p.event === 'retest_requested' || p.event === 'fix_verified');
/** Mark done's two events, which a retest that marks a fix or creates a check sends too. */
const markEvents = () =>
  h.posthog.filter((p) => p.event === 'fix_marked_done' || p.event === 'check_started');

describe('POST /api/fixes/[id]/retest', () => {
  it('404 with V2_CHECKS_PUBLIC unset, before anything else runs', async () => {
    delete process.env.V2_CHECKS_PUBLIC;
    expect(await answer(await post(fw.ranked[0]!))).toEqual([404, { code: 'not_found' }]);
    expect(h.log).toEqual([]);
  });

  it.each([
    ['CRAWL_PAUSED', '1', 'paused'],
    ['V2_PIPELINE', '', 'unavailable'],
  ])('503 with %s=%j, before the session', async (name, value, code) => {
    process.env[name] = value;
    expect(await answer(await post(fw.ranked[0]!))).toEqual([503, { code }]);
    expect(h.log).toEqual([]);
  });

  it('401 auth_required signed out, with no service-role client', async () => {
    h.user = null;
    expect(await answer(await post(fw.ranked[0]!))).toEqual([401, { code: 'auth_required' }]);
    expect(h.log).toEqual(['supabaseServer']);
  });

  it('the same 404 for another account’s fix, no such fix and a malformed id, with no service-role client', async () => {
    const theirs = fw.stranger.seeded.site_fixes[0]!.pk.id as string;
    for (const id of [theirs, randomUUID(), 'not-an-id']) {
      h.log.length = 0;
      expect(await answer(await post(id))).toEqual([404, { code: 'not_found' }]);
      expect(h.log).toEqual(['supabaseServer']);
    }
    expect(events()).toEqual([]);
  });

  it('402 fixesVisible for a fix Free does not open, nothing marked, nothing sent', async () => {
    expect(await answer(await post(fw.ranked[4]!))).toEqual([
      402,
      { code: 'upgrade_required', gate: 'fixesVisible' },
    ]);
    expect(await statusOf(fw.ranked[4]!)).toBe('open');
    expect(h.log).not.toContain('requestRecheck');
    expect(events()).toEqual([]);
  });

  it('Free, one proof per site: a retest of another fix is 402 fixProofs, nothing marked or queued, neither event', async () => {
    expect(await answer(await post(fw.ranked[1]!))).toEqual([
      402,
      { code: 'upgrade_required', gate: 'fixProofs' },
    ]);
    expect(await statusOf(fw.ranked[1]!)).toBe('open');
    expect(h.log).not.toContain('requestRecheck');
    expect(events()).toEqual([]);
    expect(markEvents()).toEqual([]);
  });

  it('Pro is not limited: a second proof on the site may be retested', async () => {
    await makePro(fw.db, fw.w.accountId);
    const [status, body] = await answer(await post(fw.ranked[1]!));
    expect([status, body.status]).toEqual([200, 'retest_started']);
    expect(events()[0]!.properties).toMatchObject({ plan: 'pro', scheduled: false });
  });

  it('a fix reopened since its proof frees Free’s one proof', async () => {
    await fw.db.query(
      `insert into public.fix_events (id, fix_id, at, kind, by_seat_id, check_id) values ($1, $2, now() + interval '1 second', 'reopened', null, $3)`,
      [randomUUID(), seededProof(), fw.checkId],
    );
    await fw.db.query(
      `update public.site_fixes set status = 'reopened', last_state = 'detected', rank = 1 where id = $1`,
      [seededProof()],
    );
    const [status, body] = await answer(await post(fw.ranked[1]!));
    expect([status, body.status]).toEqual([200, 'retest_started']);
  });
  it('Pro: marks an open fix done, queues a fix re-check, and sends one retest_requested', async () => {
    const [status, body] = await answer(await post(seededProof()));
    expect(status).toBe(200);
    expect(body).toMatchObject({ status: 'retest_started', marked: true });
    expect(await statusOf(seededProof())).toBe('marked_done');
    expect(h.asked).toEqual([
      {
        siteId: fw.w.site1,
        trigger: 'fix_recheck',
        cap: expect.any(Number),
        requestedByUserId: fw.w.ownerId,
      },
    ]);
    expect(events()).toHaveLength(1);
    expect(events()[0]!.event).toBe('retest_requested');
    expect(events()[0]!.properties).toMatchObject({
      finding_type: 'orphan_pages',
      scheduled: false,
      plan: 'pro',
      account_id: fw.w.accountId,
    });
    expect(JSON.stringify(events()[0]!.properties)).not.toMatch(/https?:|@/);
  });

  it('a retest whose re-check was not queued sends no retest_requested', async () => {
    h.outcome = { queued: false, reason: 'capped', nextAllowedAt: '2026-12-18T00:00:00Z' };
    const [status, body] = await answer(await post(seededProof()));
    expect(status).toBe(200);
    expect(body).toMatchObject({ status: 'retest_not_started', recheck: { reason: 'capped' } });
    expect(events()).toEqual([]);
  });

  it('as Mark done: fix_marked_done for the call that marks, check_started when the re-check created a check', async () => {
    const id = fw.ranked[2]!;
    expect(await statusOf(id)).toBe('open');
    const [status, body] = await answer(await post(id));
    expect([status, body.status, body.marked]).toEqual([200, 'retest_started', true]);
    expect(markEvents().map((p) => [p.event, p.properties])).toEqual([
      ['fix_marked_done', expect.objectContaining({ type: expect.any(String) })],
      [
        'check_started',
        expect.objectContaining({
          trigger: 'fix_recheck',
          check_ref: expect.any(String),
          account_id: fw.w.accountId,
        }),
      ],
    ]);

    // Again: the fix is already marked and the re-check joins the queued one, so neither is sent.
    h.posthog.length = 0;
    h.outcome = { queued: true, checkId: '7a000000-0000-4000-8000-000000000001', created: false };
    const [, again] = await answer(await post(id));
    expect([again.status, again.marked]).toEqual(['retest_started', false]);
    expect(markEvents()).toEqual([]);
    expect(events().map((p) => p.event)).toEqual(['retest_requested']);
  });

  it('a mark whose re-check was not queued still sends fix_marked_done, and no check_started', async () => {
    const id = fw.ranked[3]!;
    expect(await statusOf(id)).toBe('open');
    h.outcome = { queued: false, reason: 'capped', nextAllowedAt: '2026-12-18T00:00:00Z' };
    const [status, body] = await answer(await post(id));
    expect([status, body.status, body.marked]).toEqual([200, 'retest_not_started', true]);
    expect(markEvents().map((p) => p.event)).toEqual(['fix_marked_done']);
  });
});
