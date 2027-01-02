/**
 * A proof report's PDF from its page (issue #647): made by POST /api/reports, downloaded, listed under
 * "Reports made", and shared by a link that needs no session, over PGlite with every migration applied,
 * so row security, `seat_may`, the plan and the share functions decide for real. The bucket is a map in
 * memory. The account is `scopeWorld`'s agency with two client sites; the clock stands at 10 December.
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyAllMigrations, freshDb } from '@/__tests__/helpers/pglite-migrations';
import type { Call } from '@/__tests__/helpers/postgrest-pglite';
import { insertRow, ROWS } from '@/__tests__/helpers/v2-check-tables';
import {
  addSeat,
  adminOver,
  keptSite,
  makePaid,
  person,
  scopeWorld,
  sessionOver,
  type Person,
  type ScopeWorld,
} from '@/lib/v2/account/sites-test-support';
import { fixture } from '@/lib/v2/fixtures';
import { pgliteCheckReader } from '@/lib/v2/pipeline/test-support/pglite';
import type { ReportDoc } from '@/lib/v2/reports/generate';
import { memoryReportBucket } from '@/lib/v2/reports/generate-test-support';

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  chosen: null as string | null,
  /** The share form's cookie, as the browser sends it back. */
  flash: null as string | null,
  log: [] as unknown[][],
  bucket: null as unknown as ReturnType<
    typeof import('@/lib/v2/reports/generate-test-support').memoryReportBucket
  >,
  docs: [] as ReportDoc[],
  events: [] as unknown[][],
}));

class NotFound extends Error {}

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = name === 'cm_account' ? h.chosen : name === 'cm_share_made' ? h.flash : null;
      return value === null ? undefined : { name, value };
    },
  }),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new NotFound();
  },
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => sessionOver(h.db, h.user, h.log as Call[][]),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => adminOver(h.db, h.log as Call[][]),
}));
vi.mock('@/lib/v2/pipeline/load', () => ({
  supabaseCheckReader: () => pgliteCheckReader(h.db),
}));
vi.mock('@/lib/v2/reports/generate-run', async (original) => ({
  ...(await original<typeof import('@/lib/v2/reports/generate-run')>()),
  supabaseReportBucket: () => h.bucket.bucket,
}));
vi.mock('@/lib/v2/reports/share-store', async (original) => ({
  ...(await original<typeof import('@/lib/v2/reports/share-store')>()),
  supabaseShareFiles: () => ({
    signedUrl: (...a: [string, number, string?]) => h.bucket.bucket.signedUrl(...a),
    read: async (path: string) => h.bucket.objects.get(path)!.bytes,
  }),
}));
vi.mock('@/lib/v2/reports/pdf', async (original) => {
  const real = await original<typeof import('@/lib/v2/reports/pdf')>();
  return {
    ...real,
    renderPdf: (doc: ReportDoc) => {
      h.docs.push(doc);
      return real.renderPdf(doc);
    },
  };
});
vi.mock('@/lib/v2/agency/events', async (original) => ({
  ...(await original<typeof import('@/lib/v2/agency/events')>()),
  agencyCaptureFor:
    () =>
    async (...a: unknown[]) =>
      void h.events.push(a),
}));

import { GET as DOWNLOAD } from '../api/report-files/[id]/download/route';
import { POST as SHARE } from '../api/report-files/[id]/share/route';
import { POST as MAKE } from '../api/reports/route';
import { GET as OPEN } from '../s/[token]/route';
import ReportPage from './[id]/page';
import ReportsPage from './(list)/page';

const NOW = '2026-12-10T15:00:00.000Z';
const ORIGIN = 'https://crawlmouse.com';
const GRADED = fixture('bad-site').checks.find((c) => c.status === 'finished')!;

let w: ScopeWorld;
let strangersSite: string;
/** An account manager whose seat covers site2 only. */
let scoped: Person;
const checks = [randomUUID(), randomUUID()];

/** "C 60" as an AI grade whose components, each filled in turn to its maximum, sum to it. */
function aiGrade(said: string) {
  const [grade, total] = said.split(' ');
  const given = GRADED.ai_readability!;
  let left = Number(total);
  const components = Object.fromEntries(
    Object.entries(given.components).map(([k, c]) => {
      const score = Math.min(left, c.max);
      left -= score;
      return [k, { ...c, score }];
    }),
  );
  return { ...given, components, grade, total: Number(total) };
}

/** A finished check of the site with these two grades. */
async function graded(id: string, siteId: string, at: string, seo: string, ai: string) {
  const [seoGrade, seoScore] = seo.split(' ');
  await insertRow(h.db, 'checks', {
    ...ROWS.checks(id, siteId),
    ...Object.fromEntries(
      ['coverage', 'structure', 'without_js', 'content', 'signals', 'crawlers', 'stack'].map(
        (k) => [k, GRADED[k as keyof typeof GRADED]],
      ),
    ),
    technical_seo: {
      ...GRADED.technical_seo!,
      score: Number(seoScore),
      grade: seoGrade,
      refusal: { refused: false, triggers: [], confidenceCapped: false, unevaluable: [] },
    },
    ai_readability: aiGrade(ai),
    queued_at: at,
    started_at: at,
    tested_at: at,
    finished_at: at,
  });
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-20T06:00:00.000Z') });
  h.db = await freshDb();
  await applyAllMigrations(h.db);
  w = await scopeWorld(h.db);
  strangersSite = (await keptSite(h.db, w.stranger.accountId)).id;
  scoped = await person(h.db, 'scoped');
  await addSeat(h.db, w.accountId, scoped, 'account_manager', [w.site2.id]);
  vi.useRealTimers();
  await graded(checks[0]!, w.site1.id, '2026-12-02T11:00:00.000Z', 'B- 70', 'C 60');
  await graded(checks[1]!, w.site1.id, '2026-12-09T11:00:00.000Z', 'B 81.5', 'A- 88');
}, 300_000);
afterAll(async () => h.db?.close());
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) });
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('NEXT_PUBLIC_BASE_URL', ORIGIN);
  vi.stubEnv('V2_PROOF_REPORTS_V1', '1');
  await h.db.query('delete from public.reports');
  h.bucket = memoryReportBucket();
  h.flash = null;
  h.docs.length = 0;
  h.events.length = 0;
  as(w.owner);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const at = (now: string) => vi.setSystemTime(new Date(now));
const as = (p: Pick<Person, 'id' | 'email'> | null, chosen: string | null = w.accountId) => {
  h.user = p && { id: p.id, email: p.email };
  h.chosen = chosen;
};
const december = () => `${w.site1.id}-2026-12`;
const pageOf = (id: string) => `/reports/${id}`;
const text = (html: string) =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');
const open = async (id = december(), query: Record<string, string> = {}) =>
  renderToStaticMarkup(
    await ReportPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve(query) }),
  );
const files = async () =>
  renderToStaticMarkup(await ReportsPage({ searchParams: Promise.resolve({ view: 'files' }) }));

/** A form posted from `from`, or JSON. */
function posted(path: string, fields: Record<string, string>, from: string | null) {
  return new Request(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: from
      ? { 'content-type': 'application/x-www-form-urlencoded', referer: `${ORIGIN}${from}` }
      : { 'content-type': 'application/json' },
    body: from ? new URLSearchParams(fields).toString() : JSON.stringify(fields),
  });
}
const make = (siteId = w.site1.id, from: string | null = null, month = '2026-12') =>
  MAKE(posted('/api/reports', { kind: 'proof_report', siteId, month }, from));
const share = (id: string, from: string | null = null, fields: Record<string, string> = {}) =>
  SHARE(posted(`/api/report-files/${id}/share`, fields, from), { params: Promise.resolve({ id }) });
const follow = (url: string) =>
  OPEN(new Request(url), { params: Promise.resolve({ token: url.split('/').at(-1)! }) });
async function made(): Promise<string> {
  const res = await make();
  expect(res.status).toBe(201);
  return ((await res.json()) as { reportId: string }).reportId;
}
const rows = async () =>
  (
    await h.db.query<Record<string, unknown>>(
      'select id, kind, format, file_state, covers_check_ids, period_start, period_end from public.reports',
    )
  ).rows;

describe('making the PDF', () => {
  it('is offered plainly on the page, posts the site and the month, and stores what the page says', async () => {
    const before = await open();
    expect(text(before)).toContain('Make the PDF');
    expect(text(before)).not.toContain('Make share link');
    expect(before).toContain('name="month" value="2026-12"');
    // The page asks nothing of the reader: nothing on it is orange.
    expect(before).toContain('data-v2-button="default"');
    expect(before).not.toContain('data-v2-primary');

    const id = await made();
    expect(await rows()).toMatchObject([
      {
        id,
        kind: 'proof_report',
        format: 'pdf',
        file_state: 'stored',
        covers_check_ids: checks,
        period_end: new Date(NOW),
      },
    ]);
    const file = h.bucket.objects.get(`${w.accountId}/${id}.pdf`)!;
    expect(new TextDecoder().decode(file.bytes.slice(0, 5))).toBe('%PDF-');
    const page = text(before);
    const [doc] = h.docs;
    expect(page).toContain(doc!.title);
    expect(doc!.sections.map((s) => s.heading)).toEqual([
      'Where it stands',
      'Grades over the period',
      'Fixes proven this month',
      'Incidents and recoveries',
      'What this report did not measure',
    ]);
    expect(h.events).toMatchObject([
      ['report_generated', { accountId: w.accountId }, { kind: 'proof_report', format: 'pdf' }],
    ]);
  });

  it('sends its form back to the page, which then offers the download with its size and a link', async () => {
    const res = await make(w.site1.id, pageOf(december()));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${pageOf(december())}?notice=report_made`);
    const page = text(await open(december(), { notice: 'report_made' }));
    expect(page).toContain('The PDF is made. Download it below.');
    expect(page).toMatch(/Download · \d+ KB/);
    expect(page).toContain('Make share link');
    expect(page).toContain('Make a new PDF');
  });

  it('is listed under Reports made as a proof report of its month, and downloads under that name', async () => {
    const id = await made();
    const page = await files();
    const html = text(page);
    expect(html).toContain('Proof report');
    expect(html).toContain('December 2026, up to Thu 10 Dec');
    // Its row opens the report's own page, and has the file to download and to share.
    expect(page).toContain(`href="/reports/${w.site1.id}-2026-12"`);
    expect(page).toContain(`/api/report-files/${id}/download`);
    expect(page).toContain(`/api/report-files/${id}/share`);
    const res = await DOWNLOAD(new Request(ORIGIN), { params: Promise.resolve({ id }) });
    expect(res.status).toBe(302);
    expect(h.bucket.signed.at(-1)).toEqual([
      `${w.accountId}/${id}.pdf`,
      600,
      `crawlmouse-${w.site1.host}-2026-12-10-proof-report.pdf`,
    ]);
  });

  it('shows a month’s own file only, and none on a month with no full audit', async () => {
    await made();
    const october = text(await open(`${w.site1.id}-2026-10`));
    expect(october).toContain('Make the PDF');
    expect(october).not.toContain('Download ·');
    expect(text(await open(`${w.site1.id}-2026-11`))).not.toContain('Make the PDF');
    const res = await make(w.site1.id, null, '2026-11');
    expect(res.status).toBe(400);
    expect(await rows()).toHaveLength(1);
  });

  it('says so and keeps nothing to download when the file could not be stored', async () => {
    h.bucket.state.refuse = true;
    const res = await make(w.site1.id, pageOf(december()));
    expect(res.headers.get('location')).toBe(`${pageOf(december())}?notice=report_failed`);
    expect(await rows()).toMatchObject([{ file_state: 'failed' }]);
    expect(text(await open())).not.toContain('Download ·');
  });
});

describe('who may', () => {
  it('a manager scoped to one client makes that client’s and no other’s', async () => {
    as(scoped);
    expect((await make(w.site1.id)).status).toBe(404);
    expect((await make(w.site2.id, null, '2026-10')).status).toBe(201);
    as(w.owner);
    const id = await made();
    as(scoped);
    expect((await share(id)).status).toBe(404);
    const res = await DOWNLOAD(new Request(ORIGIN), { params: Promise.resolve({ id }) });
    expect(res.status).toBe(404);
    expect(text(await files())).not.toContain(w.site1.host);
  });

  it('a developer makes and downloads one of a covered site, as an audit PDF, and may not share it', async () => {
    as(w.developer);
    const id = await made();
    const page = text(await open());
    expect(page).toContain('Download ·');
    expect(page).not.toContain('Make share link');
    expect((await share(id)).status).toBe(403);
    expect((await make(w.site2.id, null, '2026-10')).status).toBe(404);
  });

  it('another account’s site is a 404, signed out a 401, and Free a 402 with nothing written', async () => {
    expect((await make(strangersSite)).status).toBe(404);
    as(null);
    expect((await make()).status).toBe(401);
    as(w.stranger, w.stranger.accountId);
    expect((await make()).status).toBe(404);
    expect((await make(strangersSite)).status).toBe(402);
    expect(await rows()).toEqual([]);
  });

  it('Pro may', async () => {
    at('2026-12-01T12:00:00.000Z');
    const pro = await person(h.db, 'pro');
    await makePaid(h.db, pro.accountId, 'pro');
    const site = (await keptSite(h.db, pro.accountId)).id;
    await graded(randomUUID(), site, '2026-12-03T11:00:00.000Z', 'B 80', 'B 80');
    at(NOW);
    as(pro, pro.accountId);
    expect((await make(site)).status).toBe(201);
  });
});

describe('the share link', () => {
  it('is made from the page, shown there once, and opens the PDF with no session for 30 days', async () => {
    const id = await made();
    const res = await share(id, pageOf(december()));
    expect(res.headers.get('location')).toBe(`${pageOf(december())}?notice=share_made`);
    const cookie = res.headers.get('set-cookie')!;
    // The page is under the cookie's path, so the browser sends it there.
    expect(cookie).toContain('Path=/reports;');
    h.flash = /^cm_share_made=([^;]+)/.exec(cookie)![1]!;
    const page = await open(december(), { notice: 'share_made' });
    const url = /https:\/\/crawlmouse\.com\/s\/[\w-]{22}/.exec(text(page))![0];
    expect(text(page)).toContain('Link · until Sat 9 Jan');

    as(null);
    const opened = await follow(url);
    expect(opened.status).toBe(302);
    expect(h.bucket.signed.at(-1)).toEqual([
      `${w.accountId}/${id}.pdf`,
      60,
      `crawlmouse-${w.site1.host}-2026-12-10-proof-report.pdf`,
    ]);
    at('2027-01-09T14:59:00.000Z');
    expect((await follow(url)).status).toBe(302);
    at('2027-01-09T15:00:01.000Z');
    expect((await follow(url)).status).toBe(410);
  });

  it('is withdrawn from the page, and goes back to the list when posted from there', async () => {
    const id = await made();
    const { url } = (await (await share(id)).json()) as { url: string };
    const res = await share(id, pageOf(december()), { _method: 'DELETE' });
    expect(res.headers.get('location')).toBe(`${pageOf(december())}?notice=share_revoked`);
    expect((await follow(url)).status).toBe(410);
    const fromList = await share(id, '/reports');
    expect(fromList.headers.get('location')).toBe('/reports?notice=share_made');
  });
});

describe('with V2_PROOF_REPORTS_V1 off', () => {
  it('refuses the request as any it does not know, and the lists say nothing of a file made before', async () => {
    const none = await files();
    await made();
    vi.stubEnv('V2_PROOF_REPORTS_V1', '');
    expect((await make()).status).toBe(400);
    expect(await rows()).toHaveLength(1);
    expect(await files()).toBe(none);
    await expect(open()).rejects.toBeInstanceOf(NotFound);
  });
});
