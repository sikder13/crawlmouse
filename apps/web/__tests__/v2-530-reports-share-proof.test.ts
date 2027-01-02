/**
 * Issue #530, end to end below the browser: one kept site is audited, a fix is retested through its
 * route, the site is checked again, and then the two checks are compared, the exports downloaded, a
 * link shared and the fix page opened, each through the route or page the app serves.
 *
 * The app's own supabase-js clients talk HTTP to the launch walk's stand-in (tests/e2e/harness):
 * every migration over PGlite, and private buckets with signed addresses. The checks are built and
 * persisted as the pipeline's finish step does (harness/checks.ts). Not real: the crawl, which is the
 * engine's recorded site, and the platform behind the stand-in.
 *
 * Faked here: the session (a client carrying the stand-in's token, or none), the request's cookies
 * and headers, which Next supplies, and the send to Inngest, which is recorded.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ReactElement } from 'react';
import type { PGlite } from '@electric-sql/pglite';
import { createClient } from '@supabase/supabase-js';
import { PDFDocument } from 'pdf-lib';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { keptSite, makePaid } from '../lib/v2/account/sites-test-support';
import { GONE_PAGE } from '../lib/v2/reports/share-gone';
import { personalAccount } from './helpers/v2-check-tables';

const h = vi.hoisted(() => ({
  /** The signed-in user's token, or null for a visitor with no session. */
  token: null as string | null,
  cookies: new Map<string, string>(),
  /** Each event handed to Inngest. */
  sent: [] as { name: string; data: Record<string, unknown> }[],
}));

// The client is made when its module loads, before the stand-in has a port, so an address set later
// would not reach it: its send is replaced, and no event can leave this process.
vi.mock('../../../inngest/client', async (original) => {
  const real = await original<typeof import('../../../inngest/client')>();
  real.inngest.send = (async (event: (typeof h.sent)[number]) => {
    h.sent.push(event);
    return { ids: [] };
  }) as unknown as typeof real.inngest.send;
  return real;
});
// The fix page asks the router for itself again after a re-check (PageRefresh): none is mounted here.
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: () => {} }),
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      h.cookies.has(name) ? { name, value: h.cookies.get(name)! } : undefined,
    getAll: () => [...h.cookies].map(([name, value]) => ({ name, value })),
  }),
  headers: async () => new Headers(),
}));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => {
    const token = h.token;
    const client = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        auth: { persistSession: false },
        ...(token === null ? {} : { global: { headers: { Authorization: `Bearer ${token}` } } }),
      },
    );
    const getUser = client.auth.getUser.bind(client.auth);
    client.auth.getUser = (async () =>
      token === null
        ? { data: { user: null }, error: null }
        : getUser(token)) as unknown as typeof client.auth.getUser;
    return client;
  },
}));

// The harness lives outside this package, so it is loaded at run time with the shapes used here
// (as e2e-standin-or-filter.test.ts does) rather than pulled into this package's tsc.
const HARNESS = '../../../tests/e2e/harness/';
interface Standin {
  db: PGlite;
  auth: { create(email: string): Promise<{ id: string }> };
  close(): Promise<void>;
}
interface Harness {
  startStandin(port: number): Promise<Standin>;
  tokenFor(userId: string): string;
  finishCheck(db: PGlite, siteId: string): Promise<string>;
}

const ORIGIN = 'https://crawlmouse.com';

let s: Standin;
let owner: { id: string; token: string; accountId: string };
let site: { id: string; host: string };
/** The first audit, and the re-check the retest queued. */
let first: string;
let second: string;
/** The orphan page's fix, which the re-check clears, and one the re-check finds again. */
let cleared: { id: string; title: string };
let stillThere: { id: string; title: string };
let retests: { status: number; body: Record<string, unknown> }[];

const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });

const q = async <T>(sql: string, params: unknown[] = []) => (await s.db.query<T>(sql, params)).rows;

const asOwner = () => {
  h.token = owner.token;
};
const signedOut = () => {
  h.token = null;
};

function request(path: string, method: string, body?: unknown) {
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers: {
      origin: ORIGIN,
      'x-forwarded-for': '203.0.113.9',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
const params = <T>(p: T) => ({ params: Promise.resolve(p) });

async function retest(fixId: string) {
  const { POST } = await import('../app/api/fixes/[id]/retest/route');
  const res = await POST(request(`/api/fixes/${fixId}/retest`, 'POST', {}), params({ id: fixId }));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

/** Makes a report as the Reports page does; its id. */
async function make(body: Record<string, string>): Promise<string> {
  const { POST } = await import('../app/api/reports/route');
  const res = await POST(request('/api/reports', 'POST', { siteId: site.id, ...body }));
  const answer = (await res.json()) as { reportId: string };
  expect([res.status, answer]).toEqual([201, { reportId: expect.any(String) }]);
  return answer.reportId;
}

/** The bytes at a redirect's address, fetched over HTTP as a browser follows it. */
async function follow(res: Response) {
  expect(res.status).toBe(302);
  const at = new URL(res.headers.get('location')!);
  const file = await fetch(at);
  expect(file.status).toBe(200);
  return {
    name: at.searchParams.get('download'),
    type: file.headers.get('content-type'),
    bytes: Buffer.from(await file.arrayBuffer()),
  };
}

async function download(reportId: string) {
  const { GET } = await import('../app/api/report-files/[id]/download/route');
  return follow(
    await GET(request(`/api/report-files/${reportId}/download`, 'GET'), params({ id: reportId })),
  );
}

/** Makes the owner's share link of a report; the token its address carries. */
async function share(reportId: string): Promise<string> {
  asOwner();
  const { POST } = await import('../app/api/report-files/[id]/share/route');
  const res = await POST(
    request(`/api/report-files/${reportId}/share`, 'POST', {}),
    params({ id: reportId }),
  );
  expect(res.status).toBe(201);
  const { url } = (await res.json()) as { url: string };
  expect(url.startsWith(`${ORIGIN}/s/`)).toBe(true);
  return url.slice(`${ORIGIN}/s/`.length);
}

async function revoke(reportId: string) {
  asOwner();
  const { DELETE } = await import('../app/api/report-files/[id]/share/route');
  const res = await DELETE(
    request(`/api/report-files/${reportId}/share`, 'DELETE'),
    params({ id: reportId }),
  );
  expect(res.status).toBe(200);
}

const expire = (reportId: string) =>
  q(`update public.share_links set expires_at = now() - interval '1 second' where report_id = $1`, [
    reportId,
  ]);

/** Opens a share link's address with no session. */
async function open(token: string): Promise<Response> {
  signedOut();
  const { GET } = await import('../app/s/[token]/route');
  return GET(request(`/s/${token}`, 'GET'), params({ token }));
}

/** The shared proof page, signed out, with whatever cookie the visitor holds. */
async function sharedPage(reportId: string): Promise<string> {
  signedOut();
  const { default: Page } = await import('../app/s/view/[reportId]/page');
  return renderToStaticMarkup(await Page(params({ reportId })));
}

/** Opens a proof page's link signed out and keeps the cookie it sets, as a browser does. */
async function openProof(token: string, reportId: string): Promise<string> {
  const res = await open(token);
  expect(res.status).toBe(303);
  expect(res.headers.get('location')).toBe(`${ORIGIN}/s/view/${reportId}`);
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith('cm_share='))!;
  h.cookies.set('cm_share', cookie.slice('cm_share='.length).split(';')[0]!);
  return sharedPage(reportId);
}

async function expectGone(token: string) {
  const res = await open(token);
  expect(res.status).toBe(410);
  expect(res.headers.get('location')).toBeNull();
  expect(await res.text()).toBe(GONE_PAGE);
}

/** The fix page of `checkId`: the route's element is the async FixPage, so it is called. */
async function fixPage(checkId: string, fixId: string): Promise<string> {
  const { default: Route } = await import('../app/audit/[id]/fix/[fixId]/page');
  const element = (await Route({
    params: Promise.resolve({ id: checkId, fixId }),
    searchParams: Promise.resolve({}),
  })) as ReactElement<object, (props: object) => Promise<ReactElement>>;
  return renderToStaticMarkup(await element.type(element.props));
}

/** The proof card's markup on a fix page, up to the end of its section, or null with no card. */
const cardIn = (html: string): string | null =>
  /<section[^>]*data-v2-fix-proof-card.*?<\/section>/s.exec(html)?.[0] ?? null;

/** What a page says, without its markup. */
const words = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

/** A comparison of the site's two checks, with what a reader of either page must see in it. */
async function comparison() {
  asOwner();
  const id = await make({ kind: 'compare', checkId: second, previousCheckId: first });
  const scores = await q<{ id: string; score: number }>(
    `select id, (technical_seo ->> 'score')::float score from public.checks where site_id = $1`,
    [site.id],
  );
  const scoreOf = (checkId: string) => scores.find((r) => r.id === checkId)!.score;
  return { id, before: scoreOf(first), after: scoreOf(second) };
}

/** The two checks' own scores, the earlier one first, and the fix the later check cleared. */
function expectCompares(html: string, c: { before: number; after: number }) {
  const said = words(html);
  expect(said).toContain(site.host);
  expect(c.before).not.toBe(c.after);
  const pair = / Technical SEO Before (.*?) After (.*?) AI readability Before /.exec(said);
  expect(pair?.[1]).toContain(` ${c.before} `);
  expect(pair?.[1]).not.toContain(` ${c.after} `);
  expect(pair?.[2]).toContain(` ${c.after} `);
  expect(said).toContain(`Resolved: ${cleared.title}`);
}

beforeAll(async () => {
  const harness = {
    ...((await import(/* @vite-ignore */ `${HARNESS}standin`)) as Harness),
    ...((await import(/* @vite-ignore */ `${HARNESS}checks`)) as Harness),
  };
  const port = await freePort();
  // Set before a route is loaded: the clients read these when they are made.
  for (const [name, value] of Object.entries({
    NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${port}`,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'standin-anon-key',
    SUPABASE_SERVICE_ROLE_KEY: 'standin-service-role-key',
    NEXT_PUBLIC_BASE_URL: ORIGIN,
    NEXT_PUBLIC_POSTHOG_KEY: '',
    V2_CHECKS_PUBLIC: '1',
    V2_PIPELINE: '1',
    CRAWL_PAUSED: '',
  }))
    vi.stubEnv(name, value);
  s = await harness.startStandin(port);

  const { id } = await s.auth.create('owner@example.com');
  const { accountId } = await personalAccount(s.db, id);
  owner = { id, accountId, token: harness.tokenFor(id) };
  await makePaid(s.db, accountId, 'pro');
  site = await keptSite(s.db, accountId);
  await q(
    `insert into public.checks (site_id, status, trigger, grade_version, queued_at)
     values ($1, 'queued', 'first_audit', '2.0.0', now())`,
    [site.id],
  );
  first = await harness.finishCheck(s.db, site.id);

  const fixes = await q<{ id: string; type: string; title: string }>(
    `select id, type, title from public.site_fixes where site_id = $1 and status = 'open'
      order by number`,
    [site.id],
  );
  cleared = fixes.find((f) => f.type === 'orphan_pages')!;
  stillThere = fixes.find((f) => f.type === 'redirect_chain')!;
  asOwner();
  retests = [await retest(cleared.id), await retest(stillThere.id)];
  second = await harness.finishCheck(s.db, site.id);
}, 300_000);

afterAll(async () => {
  vi.unstubAllEnvs();
  await s?.close();
  await s?.db.close();
});

beforeEach(async () => {
  asOwner();
  h.cookies.clear();
  // Each test makes a report of its own: one asked for again a moment later is the one there is.
  await q(`delete from public.rate_limits where bucket_key like 'report-same:%'`);
  await q(`update public.reports set created_at = created_at - interval '5 minutes'`);
});

describe('comparing two checks of one site', () => {
  it('makes a comparison its member opens: both checks’ scores, the earlier first, and the fix the later cleared', async () => {
    const c = await comparison();
    const { default: Page } = await import('../app/reports/[id]/page');
    expectCompares(renderToStaticMarkup(await Page(params({ id: c.id }))), c);
  });
});

describe('the exports of a check, downloaded from the address the route redirects to', () => {
  /** The name a file of `what` downloads under: the site and today, as the report was just made. */
  const named = (what: string) =>
    expect.stringMatching(
      new RegExp(`^crawlmouse-${site.host.replace('.', '\\.')}-\\d{4}-\\d{2}-\\d{2}-${what}$`),
    );
  const count = async (table: 'page_results' | 'link_edges' | 'access_tests', checkId: string) =>
    (
      await q<{ n: number }>(`select count(*)::int n from public.${table} where check_id = $1`, [
        checkId,
      ])
    )[0]!.n;

  it('PDF: a PDF that opens, of the size the report’s row says', async () => {
    const id = await make({ kind: 'audit_pdf', checkId: second });
    const file = await download(id);
    expect(file).toMatchObject({ name: named('audit\\.pdf'), type: 'application/pdf' });
    expect(file.bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const pdf = await PDFDocument.load(file.bytes, { updateMetadata: false });
    expect(pdf.getTitle()).toBe('Audit report');
    expect(pdf.getPageCount()).toBeGreaterThan(0);
    expect(
      await q(`select file_state, byte_count::int as bytes from public.reports where id = $1`, [
        id,
      ]),
    ).toEqual([{ file_state: 'stored', bytes: file.bytes.length }]);
  });

  it('CSV: a header and one record for each page the check stored', async () => {
    const file = await download(await make({ kind: 'raw_export', format: 'csv', checkId: second }));
    expect(file).toMatchObject({ name: named('export\\.csv'), type: 'text/csv; charset=utf-8' });
    const [header, ...records] = file.bytes.toString('utf8').trimEnd().split('\r\n');
    expect(header).toMatch(/^"url","final_url","status_code",/);
    const pages = await q<{ url: string }>(
      `select url from public.page_results where check_id = $1`,
      [second],
    );
    expect(pages.length).toBeGreaterThan(1);
    expect(records.map((r) => /^"([^"]*)"/.exec(r)?.[1]).sort()).toEqual(
      pages.map((p) => p.url).sort(),
    );
  });

  it('JSON: the check asked for, with each page, link and crawler test it stored', async () => {
    // The first audit, which has crawler tests; the re-check the harness builds has none.
    const file = await download(await make({ kind: 'raw_export', format: 'json', checkId: first }));
    expect(file).toMatchObject({ name: named('export\\.json'), type: 'application/json' });
    const data = JSON.parse(file.bytes.toString('utf8')) as Record<string, unknown[]> & {
      check: { id: string; site_id: string };
    };
    expect(data.check).toMatchObject({ id: first, site_id: site.id });
    for (const table of ['page_results', 'link_edges', 'access_tests'] as const) {
      expect(data[table]!.length, table).toBeGreaterThan(0);
      expect(data[table]!.length, table).toBe(await count(table, first));
    }
  });
});

describe('a share link, opened with no session', () => {
  const ends: [string, (reportId: string) => Promise<unknown>][] = [
    ['revoked', revoke],
    ['expired', expire],
  ];

  it.each(ends)('opens the comparison, and not once it is %s', async (_how, end) => {
    const c = await comparison();
    const token = await share(c.id);
    expectCompares(await openProof(token, c.id), c);

    await end(c.id);
    await expectGone(token);
    // The page opened before, asked for again with the cookie the visitor still holds.
    const after = words(await sharedPage(c.id));
    expect(after).toContain('This report is no longer available');
    expect(after).not.toContain(site.host);
  });

  it.each(ends)(
    'downloads the PDF its owner downloads, and not once it is %s',
    async (_how, end) => {
      const id = await make({ kind: 'audit_pdf', checkId: second });
      const own = await download(id);
      const token = await share(id);
      const shared = await follow(await open(token));
      expect(shared.name).toBe(own.name);
      expect(shared.bytes.equals(own.bytes)).toBe(true);

      await end(id);
      await expectGone(token);
    },
  );
});

describe('the proof card of a retested fix', () => {
  it('the retest marks each fix done and asks for the re-check that answers it', () => {
    expect(retests).toMatchObject([
      { status: 200, body: { status: 'retest_started', marked: true, recheck: { queued: true } } },
      { status: 200, body: { status: 'retest_started', marked: true, recheck: { queued: true } } },
    ]);
    expect(retests[0]!.body.recheck).toMatchObject({ checkId: second, created: true });
    expect(h.sent[0]).toMatchObject({ name: 'check.requested', data: { checkId: second } });
  });

  it('says resolved, with the page before and after, for the fix the re-check cleared', async () => {
    const card = cardIn(await fixPage(second, cleared.id));
    expect(card).toContain('data-v2-proof-outcome="resolved"');
    const said = words(card!);
    expect(said).toMatch(/Resolved: the re-check of .* confirmed the fix\./);
    expect(said).toContain(cleared.title);
    expect(said).toMatch(/Before .* · 1 page affected After .* · No affected page still shows it/);
    expect(said).toContain('Retested pages: 1 passed · 0 failed · 0 unavailable');
    expect(said).toContain(
      `https://${site.host}/products/forgotten-lantern · no longer shows the problem`,
    );
  });

  it('says still open, and never resolved, for the fix the re-check found again', async () => {
    const card = cardIn(await fixPage(second, stillThere.id));
    expect(card).toContain('data-v2-proof-outcome="failed"');
    const said = words(card!);
    expect(said).toMatch(/Still open: the re-check of .* found it again\./);
    expect(said).toContain('Retested pages: 0 passed · 1 failed · 0 unavailable');
    expect(said).not.toContain('Resolved');
  });

  it('is in the fix’s own proof report, which a share link opens signed out', async () => {
    const id = await make({ kind: 'compare', checkId: second, fixId: cleared.id });
    const said = words(await openProof(await share(id), id));
    expect(said).toContain('Fix verified');
    expect(said).toMatch(/Fix proof Resolved: the re-check of .* confirmed the fix\./);
    expect(said).toContain('Retested pages: 1 passed · 0 failed · 0 unavailable');
  });
});
