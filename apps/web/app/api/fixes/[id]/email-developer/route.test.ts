import type { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// POST /api/fixes/[id]/email-developer (CC-26b D9, questions.md Q8). The route's guards and
// lib/v2/account/fixes.ts run over PGlite through the PostgREST stand-in; the rate limiter and the
// Inngest client are fakes that record what they are asked.

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as string | null,
  log: [] as string[],
  sent: [] as unknown[],
  limited: new Set<string>(),
  limits: [] as [string, number, number, unknown][],
  /** The PostHog payloads as the server sender would post them. */
  posthog: [] as { event: string; distinct_id: string; properties: Record<string, unknown> }[],
  sendFails: false,
}));

vi.mock('server-only', () => ({}));
// The product's server sender, with only its last step (the post to PostHog) recorded instead.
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
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async (key: string, limit: number, windowMs: number, opts: unknown) => {
    h.log.push('rateLimit');
    h.limits.push([key, limit, windowMs, opts]);
    const prefix = key.split(':').slice(0, 2).join(':');
    return {
      allowed: !h.limited.has(prefix),
      remaining: 0,
      resetAt: new Date(Date.now() + 90_000),
    };
  },
}));
vi.mock('../../../../../../../inngest/client', () => ({
  inngest: {
    send: async (event: unknown) => {
      if (h.sendFails) throw new Error('inngest: 503');
      h.log.push('inngest.send');
      h.sent.push(event);
      return { ids: ['x'] };
    },
  },
}));

import { fixWorld, makePro, type FixWorld } from '@/lib/v2/account/test-support/fix-world';
import { fixture } from '@/lib/v2/fixtures';
import { withBodies } from '@/lib/v2/view/test-support/multi-body';
import { POST } from './route';

let fw: FixWorld;
beforeAll(async () => {
  fw = await fixWorld();
  h.db = fw.db;
}, 120_000);
afterAll(async () => {
  await fw?.db.close();
});
beforeEach(async () => {
  process.env.V2_CHECKS_PUBLIC = '1';
  h.log.length = 0;
  h.sent.length = 0;
  h.limits.length = 0;
  h.posthog.length = 0;
  h.sendFails = false;
  h.limited.clear();
  h.user = fw.w.ownerId;
  // Each case starts with none of the account's tickets spent (S-10: Free sends 3).
  await fw.db.query(`delete from public.fix_email_requests`);
});

const post = (id: string, body: string, type = 'application/json') =>
  POST(
    new Request(`https://crawlmouse.com/api/fixes/${id}/email-developer`, {
      method: 'POST',
      headers: { origin: 'https://crawlmouse.com', 'content-type': type },
      body,
    }),
    { params: Promise.resolve({ id }) },
  );
/** The form as the fix page posts it, the browser naming the page in `Referer`. */
const postFrom = (id: string, referer: string, body = 'email=dev%40agency.example') =>
  POST(
    new Request(`https://crawlmouse.com/api/fixes/${id}/email-developer`, {
      method: 'POST',
      headers: {
        origin: 'https://crawlmouse.com',
        'content-type': 'application/x-www-form-urlencoded',
        referer,
      },
      body,
    }),
    { params: Promise.resolve({ id }) },
  );
const answer = async (res: Response) => [res.status, await res.json()];
const json = (email: unknown) => JSON.stringify({ email });
const requests = async (fixId: string) =>
  (
    await fw.db.query<{ n: number }>(
      `select count(*)::int as n from public.fix_email_requests where fix_id = $1`,
      [fixId],
    )
  ).rows[0]!.n;

describe('POST /api/fixes/[id]/email-developer', () => {
  it('404 with V2_CHECKS_PUBLIC unset, before anything else runs', async () => {
    delete process.env.V2_CHECKS_PUBLIC;
    expect(await answer(await post(fw.ranked[0]!, json('dev@agency.example')))).toEqual([
      404,
      { code: 'not_found' },
    ]);
    expect(h.log).toEqual([]);
  });

  it('401 auth_required signed out: no service role, no limit spent, nothing sent', async () => {
    h.user = null;
    expect(await answer(await post(fw.ranked[0]!, json('dev@agency.example')))).toEqual([
      401,
      { code: 'auth_required' },
    ]);
    expect(h.log).toEqual(['supabaseServer']);
  });

  it('404 for another account’s fix: no service role, no limit spent, nothing sent', async () => {
    const theirs = fw.stranger.seeded.site_fixes[0]!.pk.id as string;
    expect(await answer(await post(theirs, json('dev@agency.example')))).toEqual([
      404,
      { code: 'not_found' },
    ]);
    expect(h.log).toEqual(['supabaseServer']);
  });

  it('402 fixesVisible for a fix Free does not open, before any limit', async () => {
    expect(await answer(await post(fw.ranked[4]!, json('dev@agency.example')))).toEqual([
      402,
      { code: 'upgrade_required', gate: 'fixesVisible' },
    ]);
    expect(h.log).not.toContain('rateLimit');
    expect(h.sent).toEqual([]);
  });

  it.each([
    ['not an address', json('not-an-address')],
    ['no address', '{}'],
    ['another field too', JSON.stringify({ email: 'dev@agency.example', cc: 'x@y.example' })],
  ])('400 invalid_email for %s, before any limit', async (_, body) => {
    expect(await answer(await post(fw.ranked[0]!, body))).toEqual([400, { code: 'invalid_email' }]);
    expect(h.log).not.toContain('rateLimit');
    expect(h.sent).toEqual([]);
  });

  it('a developer seat records the request and sends one event naming only its row', async () => {
    h.user = fw.w.scopedUserId;
    expect(await answer(await post(fw.ranked[0]!, json('Dev@Agency.example')))).toEqual([
      200,
      { queued: true },
    ]);
    const { rows } = await fw.db.query<Record<string, unknown>>(
      `select id, fix_id, account_id, requested_by_seat_id, to_email, sent_at
         from public.fix_email_requests where fix_id = $1`,
      [fw.ranked[0]],
    );
    expect(rows).toEqual([
      {
        id: expect.any(String),
        fix_id: fw.ranked[0],
        account_id: fw.w.accountId,
        requested_by_seat_id: fw.w.scopedSeatId,
        to_email: 'dev@agency.example',
        sent_at: null,
      },
    ]);
    expect(h.sent).toEqual([
      {
        id: `fix-email:${rows[0]!.id}`,
        name: 'fix.email_developer_requested',
        data: { requestId: rows[0]!.id },
      },
    ]);
    // The address is in the row, never in the event.
    expect(JSON.stringify(h.sent).toLowerCase()).not.toContain('agency.example');
    expect(h.limits).toEqual([
      [`fix-email:fix:${fw.ranked[0]}`, 3, 86_400_000, { failClosed: true }],
      [`fix-email:user:${fw.w.scopedUserId}`, 5, 3_600_000, { failClosed: true }],
    ]);
  });

  it('a request the per-fix limit refuses spends none of the caller’s hourly sends', async () => {
    h.limited.add('fix-email:fix');
    expect((await post(fw.ranked[2]!, json('dev@agency.example'))).status).toBe(429);
    expect(h.limits.map(([key]) => key)).toEqual([`fix-email:fix:${fw.ranked[2]}`]);
  });

  it.each(['fix-email:user', 'fix-email:fix'])(
    '429 rate_limited with Retry-After when %s is spent: no row, nothing sent',
    async (bucket) => {
      h.limited.add(bucket);
      const before = await requests(fw.ranked[1]!);
      const res = await post(fw.ranked[1]!, json('dev@agency.example'));
      expect(await answer(res)).toEqual([429, { code: 'rate_limited' }]);
      expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
      expect(await requests(fw.ranked[1]!)).toBe(before);
      expect(h.sent).toEqual([]);
    },
  );
});

describe('POST /api/fixes/[id]/email-developer from a live form', () => {
  const FORM = 'application/x-www-form-urlencoded';
  const where = (res: Response) => [res.status, res.headers.get('location')];
  const CHECK = '11111111-1111-4111-8111-111111111111';
  const fixPage = (id: string) => `/audit/${CHECK}/fix/${id}`;

  it('sent from the fix page: back to that page saying so', async () => {
    const id = fw.ranked[0]!;
    const res = await postFrom(id, `https://crawlmouse.com${fixPage(id)}`);
    expect(where(res)).toEqual([303, `${fixPage(id)}?notice=email_requested`]);
    expect(h.sent).toHaveLength(1);
  });

  it('a bad address from the fix page: back to that page, nothing sent', async () => {
    const id = fw.ranked[0]!;
    const res = await postFrom(id, `https://crawlmouse.com${fixPage(id)}`, 'email=nope');
    expect(where(res)).toEqual([303, `${fixPage(id)}?notice=invalid_email`]);
    expect(h.sent).toEqual([]);
  });

  it('a limit from the fix page: back to that page', async () => {
    h.limited.add('fix-email:user');
    const id = fw.ranked[0]!;
    const res = await postFrom(id, `https://crawlmouse.com${fixPage(id)}`);
    const to = new URL(res.headers.get('location')!, 'https://crawlmouse.com');
    expect([to.pathname, to.searchParams.get('notice')]).toEqual([fixPage(id), 'rate_limited']);
    expect(h.sent).toEqual([]);
  });

  it('a fix the tier does not open, from the fix page: back to that page', async () => {
    const id = fw.ranked[3]!;
    const res = await postFrom(id, `https://crawlmouse.com${fixPage(id)}`);
    expect(where(res)).toEqual([303, `${fixPage(id)}?notice=upgrade_required`]);
  });

  describe('naming the framework on screen', () => {
    const PACKET = withBodies(fixture('bad-site').fixes.find((f) => f.packet !== null)!.packet!, [
      'wordpress',
    ]);
    const packed = async (id: string, packet: unknown) =>
      fw.db.query(`update public.site_fixes set packet = $1 where id = $2`, [
        JSON.stringify(packet),
        id,
      ]);
    afterEach(() => packed(fw.ranked[0]!, null));

    it('carries a framework the packet has a body for, on the event', async () => {
      const id = fw.ranked[0]!;
      await packed(id, PACKET);
      const res = await post(id, 'email=dev%40agency.example&framework=wordpress', FORM);
      expect(res.status).toBe(303);
      expect(h.sent).toHaveLength(1);
      expect((h.sent[0] as { data: unknown }).data).toMatchObject({ framework: 'wordpress' });
    });

    it('with no framework, the event names none', async () => {
      const id = fw.ranked[0]!;
      await packed(id, PACKET);
      await post(id, 'email=dev%40agency.example', FORM);
      expect((h.sent[0] as { data: object }).data).not.toHaveProperty('framework');
    });

    it.each([
      ['one the packet has no body for', 'shopify_liquid'],
      ['one that is not a framework', 'nonsense'],
      ['a long one', 'x'.repeat(41)],
    ])('refuses %s, and sends nothing', async (_name, framework) => {
      const id = fw.ranked[0]!;
      await packed(id, PACKET);
      const res = await post(id, `email=dev%40agency.example&framework=${framework}`, FORM);
      expect(where(res)).toEqual([303, '/dashboard?notice=invalid']);
      expect(h.sent).toEqual([]);
      expect(await requests(id)).toBe(requestsBefore);
    });

    let requestsBefore = 0;
    beforeEach(async () => {
      requestsBefore = await requests(fw.ranked[0]!);
    });
  });

  it('keeps only the path of the page it came from', async () => {
    const id = fw.ranked[0]!;
    const res = await postFrom(id, `https://crawlmouse.com${fixPage(id)}?notice=x&t=secret#y`);
    expect(where(res)).toEqual([303, `${fixPage(id)}?notice=email_requested`]);
  });

  it.each([
    ['another site', (id: string) => `https://evil.example${fixPage(id)}`],
    ['another page of the audit', () => `https://crawlmouse.com/audit/${CHECK}`],
    ['a fix address that is not ids', () => `https://crawlmouse.com/audit/x/fix/y`],
    ['a path past the fix', (id: string) => `https://crawlmouse.com${fixPage(id)}/more`],
  ])('from %s: back to the dashboard', async (_name, from) => {
    const id = fw.ranked[0]!;
    expect(where(await postFrom(id, from(id)))).toEqual([303, '/dashboard?notice=email_requested']);
  });

  it('recorded: back to the dashboard saying so, the address not in the address bar', async () => {
    const res = await post(fw.ranked[0]!, 'email=dev%40agency.example', FORM);
    expect(where(res)).toEqual([303, '/dashboard?notice=email_requested']);
    expect(h.sent).toHaveLength(1);
  });

  it('an address that is not one: back with invalid_email, nothing recorded', async () => {
    const res = await post(fw.ranked[0]!, 'email=nope', FORM);
    expect(where(res)).toEqual([303, '/dashboard?notice=invalid_email']);
    expect(h.sent).toEqual([]);
  });

  it('over a limit: back with rate_limited and when the limit resets', async () => {
    h.limited.add('fix-email:user');
    const res = await post(fw.ranked[0]!, 'email=dev%40agency.example', FORM);
    expect(res.status).toBe(303);
    const to = new URL(res.headers.get('location')!, 'https://crawlmouse.com');
    expect(to.pathname).toBe('/dashboard');
    expect(to.searchParams.get('notice')).toBe('rate_limited');
    expect(Date.parse(to.searchParams.get('next')!)).toBeGreaterThan(Date.now());
    expect(h.sent).toEqual([]);
  });

  it('a fix the tier does not open: back with upgrade_required', async () => {
    const res = await post(fw.ranked[3]!, 'email=dev%40agency.example', FORM);
    expect(where(res)).toEqual([303, '/dashboard?notice=upgrade_required']);
  });
});

// S-10: Free sends 3 developer tickets per account; Pro and Agency are not limited. `ticket_sent`
// is read from the PostHog payloads the server sender would post.
describe('POST /api/fixes/[id]/email-developer, the plan’s tickets (S-10)', () => {
  const ticketSent = () => h.posthog.filter((p) => p.event === 'ticket_sent');
  const accountRequests = async () =>
    (
      await fw.db.query<{ n: number }>(
        `select count(*)::int as n from public.fix_email_requests where account_id = $1`,
        [fw.w.accountId],
      )
    ).rows[0]!.n;

  it('sends one ticket_sent per ticket, counting the account’s tickets, with no text, address or URL', async () => {
    for (const [i, id] of [fw.ranked[0]!, fw.ranked[1]!, fw.ranked[2]!].entries()) {
      h.posthog.length = 0;
      expect(await answer(await post(id, json('dev@agency.example')))).toEqual([
        200,
        { queued: true },
      ]);
      expect(ticketSent()).toHaveLength(1);
      expect(ticketSent()[0]!.properties).toMatchObject({
        finding_type: 'orphan_pages',
        plan: 'free',
        tickets_used: i + 1,
        account_id: fw.w.accountId,
      });
      const props = JSON.stringify(ticketSent()[0]!.properties);
      expect(props).not.toMatch(/agency\.example|https?:|\/audit\/|Reproduce|@/);
      expect(Object.keys(ticketSent()[0]!.properties)).not.toEqual(
        expect.arrayContaining(['email', 'to', 'url', 'ticket', 'markdown']),
      );
    }
  });

  it('a Free account’s fourth ticket: 402 tickets, no row, nothing sent, no limit spent, no ticket_sent', async () => {
    for (const id of [fw.ranked[0]!, fw.ranked[1]!, fw.ranked[2]!]) {
      expect((await post(id, json('dev@agency.example'))).status).toBe(200);
    }
    h.sent.length = 0;
    h.limits.length = 0;
    h.posthog.length = 0;
    expect(await answer(await post(fw.ranked[0]!, json('dev@agency.example')))).toEqual([
      402,
      { code: 'upgrade_required', gate: 'tickets' },
    ]);
    expect(await accountRequests()).toBe(3);
    expect(h.sent).toEqual([]);
    expect(h.limits).toEqual([]);
    expect(ticketSent()).toEqual([]);
  });

  it('the limit is the account’s: a second member’s ticket counts against it, and a form goes back', async () => {
    h.user = fw.w.scopedUserId;
    for (const id of [fw.ranked[0]!, fw.ranked[1]!]) {
      expect((await post(id, json('dev@agency.example'))).status).toBe(200);
    }
    h.user = fw.w.ownerId;
    expect((await post(fw.ranked[2]!, json('dev@agency.example'))).status).toBe(200);
    const res = await post(
      fw.ranked[2]!,
      'email=dev%40agency.example',
      'application/x-www-form-urlencoded',
    );
    expect([res.status, res.headers.get('location')]).toEqual([
      303,
      '/dashboard?notice=upgrade_required',
    ]);
  });

  it('a send that fails sends no ticket_sent', async () => {
    h.sendFails = true;
    await expect(post(fw.ranked[0]!, json('dev@agency.example'))).rejects.toThrow('inngest');
    expect(ticketSent()).toEqual([]);
  });

  it('a request a rate limit refuses sends no ticket_sent', async () => {
    h.limited.add('fix-email:user');
    expect((await post(fw.ranked[0]!, json('dev@agency.example'))).status).toBe(429);
    expect(ticketSent()).toEqual([]);
  });

  // Last: it moves the shared account to Pro.
  it('Pro is not limited: a fourth ticket is sent, tickets_used 4, plan pro', async () => {
    await makePro(fw.db, fw.w.accountId);
    for (const id of [fw.ranked[0]!, fw.ranked[1]!, fw.ranked[2]!, fw.ranked[4]!]) {
      expect((await post(id, json('dev@agency.example'))).status).toBe(200);
    }
    expect(ticketSent().map((p) => [p.properties.plan, p.properties.tickets_used])).toEqual([
      ['pro', 1],
      ['pro', 2],
      ['pro', 3],
      ['pro', 4],
    ]);
  });
});
