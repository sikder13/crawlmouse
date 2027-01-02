/**
 * S-13: the owner's expiry and revocation of a public share link, GET/POST
 * /api/reports/[slug]/share-control, and what the shared page (/v2-report/<slug>) then shows.
 *
 * PGlite with every migration applied; the session client is the PostgREST stand-in as the caller,
 * so is_member_for_site and seat_may(mint_report) answer from SQL, and the service role is the
 * stand-in without one. The private reports bucket is an in-memory fake. The owner mints a public
 * link through POST /api/reports/mint.
 */
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyAllMigrations, freshDb } from '@/__tests__/helpers/pglite-migrations';
import {
  addSeat,
  adminOver,
  person,
  scopeWorld,
  sessionOver,
  type Person,
  type ScopeWorld,
} from '@/lib/v2/account/sites-test-support';
import { shareControlPath } from '@/lib/v2/reports/share-control';

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  objects: new Map<string, string>(),
  /** When set, every bucket read fails with this error. */
  readError: null as { message: string; statusCode?: string } | null,
  events: [] as { event: string; distinctId: string; properties: Record<string, unknown> }[],
  /** Each rate-limit key asked for, and whether the bound is spent. */
  limits: [] as string[],
  limited: false,
}));

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({
  unstable_cache: (fn: unknown) => fn,
  revalidateTag: () => {},
  revalidatePath: () => {},
}));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => sessionOver(h.db, h.user),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => adminOver(h.db).from(table),
    rpc: (fn: string, args: object) => adminOver(h.db).rpc(fn, args),
    storage: {
      from: () => ({
        download: async (path: string) => {
          if (h.readError) return { data: null, error: h.readError };
          const body = h.objects.get(path);
          if (body === undefined)
            return { data: null, error: { message: 'Object not found', statusCode: '404' } };
          return { data: new Blob([body]), error: null };
        },
        upload: async (path: string, body: string) => {
          h.objects.set(path, body);
          return { data: { path }, error: null };
        },
      }),
    },
  }),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async (key: string) => {
    h.limits.push(key);
    return { allowed: !h.limited, remaining: 1, resetAt: new Date(Date.now() + 1000) };
  },
}));
vi.mock('@/lib/analytics-server', async (original) => ({
  ...(await original<typeof import('@/lib/analytics-server')>()),
  captureServerEvent: async (
    _cookie: string | null,
    e: { event: string; distinctId: string; properties?: Record<string, unknown> },
  ) => {
    h.events.push({ event: e.event, distinctId: e.distinctId, properties: e.properties ?? {} });
  },
}));
vi.mock('@/components/analytics/ReferralCapture', () => ({ ReferralCapture: () => null }));
vi.mock('@/components/layout/Header', () => ({ Header: () => <header>v1 header</header> }));
vi.mock('@/components/layout/Footer', () => ({ Footer: () => <footer>v1 footer</footer> }));

import { POST as mint } from '@/app/api/reports/mint/route';
import { GET, POST } from './route';
import * as reportPage from '@/app/v2-report/[slug]/page';
import * as reportNotFound from '@/app/v2-report/[slug]/not-found';

const ORIGIN = 'https://crawlmouse.com';
let base: PGlite;
let w: ScopeWorld;
let developer2: Person;

beforeAll(async () => {
  base = await freshDb();
  await applyAllMigrations(base);
  w = await scopeWorld(base);
  developer2 = await person(base, 'developer2');
  await addSeat(base, w.accountId, developer2, 'developer', [w.site2.id]);
}, 300_000);
afterAll(async () => {
  await base?.close();
});
beforeEach(async () => {
  h.db = (await base.clone()) as PGlite;
  h.user = null;
  h.objects = new Map();
  h.readError = null;
  h.events = [];
  h.limits = [];
  h.limited = false;
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('NEXT_PUBLIC_BASE_URL', ORIGIN);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await h.db.close();
});

const as = (p: Pick<Person, 'id' | 'email'> | null) => {
  h.user = p && { id: p.id, email: p.email };
};
const ctx = (slug: string) => ({ params: Promise.resolve({ slug }) });
const req = (slug: string, method: string, body?: object) =>
  new Request(ORIGIN + '/api/reports/' + slug + '/share-control', {
    method,
    headers: {
      origin: ORIGIN,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const get = async (slug: string): Promise<Response> => (await GET(req(slug, 'GET'), ctx(slug)))!;
const post = async (slug: string, body: object): Promise<Response> =>
  (await POST(req(slug, 'POST', body), ctx(slug)))!;

async function mintAs(p: Person, checkId: string): Promise<string> {
  as(p);
  const res = await mint(
    new Request(ORIGIN + '/api/reports/mint', {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ checkId }),
    }),
  );
  expect(res.status).toBe(200);
  const { rows } = await h.db.query<{ slug: string }>(
    'select slug from public.public_reports where check_id = $1',
    [checkId],
  );
  h.events = [];
  return rows[0]!.slug;
}

async function page(slug: string): Promise<string> {
  try {
    return renderToStaticMarkup(
      (await reportPage.default({ params: Promise.resolve({ slug }) })) as ReactElement,
    );
  } catch (e) {
    // A closed link is a 404, whose page is the segment's own.
    if (!String((e as { digest?: unknown }).digest).includes('404')) throw e;
    return renderToStaticMarkup(createElement(reportNotFound.default));
  }
}
const GONE = 'This report is no longer available';

describe('S-13 /api/reports/[slug]/share-control', () => {
  it('answers 404 with the flag off, and 401 signed out', async () => {
    const slug = await mintAs(w.owner, w.site1.check);
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    as(w.owner);
    expect((await get(slug)).status).toBe(404);
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    as(null);
    expect((await get(slug)).status).toBe(401);
    expect((await post(slug, { revoked: true })).status).toBe(401);
    expect(h.objects.size).toBe(0);
  });

  it('lets the owner read a link with no expiry and not revoked, and set an expiry', async () => {
    const slug = await mintAs(w.owner, w.site1.check);
    as(w.owner);
    const read = await get(slug);
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ expiresAt: null, revokedAt: null });

    const before = Date.now();
    const res = await post(slug, { expiresInDays: 7 });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { expiresAt: string };
    const days = (Date.parse(body.expiresAt) - before) / 86_400_000;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThan(7.01);
    // Stored under the sha256 of the slug, never the slug itself.
    expect([...h.objects.keys()]).toEqual([shareControlPath(slug)]);
    expect([...h.objects.keys()][0]).not.toContain(slug);
  });

  it('refuses an expiry that is not one of the choices', async () => {
    const slug = await mintAs(w.owner, w.site1.check);
    as(w.owner);
    expect((await post(slug, { expiresInDays: 3 })).status).toBe(400);
    expect((await post(slug, { expiresInDays: 365 })).status).toBe(400);
    expect(h.objects.size).toBe(0);
  });

  it('a revoked link shows the neutral page with nothing of the report; restoring opens it again', async () => {
    const slug = await mintAs(w.owner, w.site1.check);
    expect(await page(slug)).not.toContain(GONE);
    const host = (
      await h.db.query<{ domain: string }>(
        'select domain from public.public_reports where slug = $1',
        [slug],
      )
    ).rows[0]!.domain;

    as(w.owner);
    expect((await post(slug, { revoked: true })).status).toBe(200);
    const closed = await page(slug);
    expect(closed).toContain(GONE);
    expect(closed).not.toContain(host);

    as(w.owner);
    expect((await post(slug, { revoked: false })).status).toBe(200);
    expect(await page(slug)).not.toContain(GONE);
  });

  it('an expired link shows the neutral page; clearing the expiry opens it again', async () => {
    const slug = await mintAs(w.owner, w.site1.check);
    h.objects.set(
      shareControlPath(slug),
      JSON.stringify({
        v: 1,
        expiresAt: new Date(Date.now() - 1000).toISOString(),
        revokedAt: null,
      }),
    );
    expect(await page(slug)).toContain(GONE);
    as(w.owner);
    expect((await post(slug, { expiresInDays: null })).status).toBe(200);
    expect(await page(slug)).not.toContain(GONE);
  });

  it('restoring a revoked link whose expiry has passed answers expired: true, and the link stays closed', async () => {
    const slug = await mintAs(w.owner, w.site1.check);
    const past = new Date(Date.now() - 1000).toISOString();
    h.objects.set(
      shareControlPath(slug),
      JSON.stringify({ v: 1, expiresAt: past, revokedAt: past }),
    );
    as(w.owner);
    const read = await get(slug);
    expect(await read.json()).toMatchObject({ expiresAt: past, revokedAt: past, expired: true });
    const res = await post(slug, { revoked: false });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ expiresAt: past, revokedAt: null, expired: true });
    expect(await page(slug)).toContain(GONE);
    // Extending the expiry reopens it.
    as(w.owner);
    const extended = await post(slug, { expiresInDays: 7 });
    expect(await extended.json()).toMatchObject({ revokedAt: null, expired: false });
    expect(await page(slug)).not.toContain(GONE);
  });

  it('reads do not spend the bound on changes; only POST is rate limited', async () => {
    const slug = await mintAs(w.owner, w.site1.check);
    as(w.owner);
    h.limits = [];
    h.limited = true;
    for (let i = 0; i < 3; i += 1) expect((await get(slug)).status).toBe(200);
    expect(h.limits).toEqual([]);
    const res = await post(slug, { revoked: true });
    expect(res.status).toBe(429);
    expect(h.limits).toEqual([`share-control:${w.owner.id}`]);
    expect(h.objects.size).toBe(0);
  });

  it('fails closed: a control that cannot be read shows the neutral page, and is not overwritten', async () => {
    const slug = await mintAs(w.owner, w.site1.check);
    h.readError = { message: 'storage unavailable', statusCode: '500' };
    expect(await page(slug)).toContain(GONE);
    as(w.owner);
    expect((await post(slug, { revoked: true })).status).toBe(503);
    expect(h.objects.size).toBe(0);
  });

  it('fails closed: a control object that is not a control shows the neutral page', async () => {
    const slug = await mintAs(w.owner, w.site1.check);
    h.objects.set(shareControlPath(slug), '{"v":1,"expiresAt":"soon"}');
    expect(await page(slug)).toContain(GONE);
  });

  it('two accounts: the other account’s owner learns nothing of this link and cannot change it', async () => {
    const mine = await mintAs(w.owner, w.site1.check);
    as(w.stranger);
    const read = await get(mine);
    expect(read.status).toBe(404);
    expect(await read.text()).toBe(JSON.stringify({ error: 'not_found' }));
    expect((await post(mine, { revoked: true })).status).toBe(404);
    expect((await post(mine, { copied: true })).status).toBe(404);
    expect(h.objects.size).toBe(0);
    expect(h.events).toEqual([]);
    // A missing link and a malformed slug are the same 404.
    as(w.owner);
    expect((await get('no-such-link')).status).toBe(404);
    expect((await get('bad slug!')).status).toBe(404);
  });

  it('a developer whose seat covers the site may not change the link (403); a removed seat learns nothing', async () => {
    const slug = await mintAs(w.owner, w.site1.check);
    as(w.developer);
    expect((await post(slug, { revoked: true })).status).toBe(403);
    as(w.removed);
    expect((await post(slug, { revoked: true })).status).toBe(404);
    expect(h.objects.size).toBe(0);
  });

  it('an account manager of the account may set the expiry', async () => {
    const slug = await mintAs(w.owner, w.site1.check);
    as(w.manager);
    expect((await post(slug, { expiresInDays: 30 })).status).toBe(200);
  });

  it('the owner copying the link sends one report_shared {kind, format, plan}, naming no slug', async () => {
    const slug = await mintAs(w.owner, w.site1.check);
    as(w.owner);
    expect((await post(slug, { copied: true })).status).toBe(200);
    const shared = h.events.filter((e) => e.event === 'report_shared');
    expect(shared).toHaveLength(1);
    expect(shared[0]!.properties).toMatchObject({ kind: 'public_link', format: 'html' });
    expect(typeof shared[0]!.properties.plan).toBe('string');
    expect(JSON.stringify(shared[0])).not.toContain(slug);
    expect(h.objects.size).toBe(0);
  });
});
