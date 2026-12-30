/**
 * S-15 (#409): the Agency isolation suite. One Agency account with two client sites (client A, the
 * engine's recorded site, and client B), read and acted on as each person: the owner, an account
 * manager with every client, a developer whose seat covers client A, a developer whose seat covers
 * client B, a member whose seat was removed, the owner of another account (an outsider), and a
 * signed-out visitor.
 *
 * Every route handler and page is its own export, on PGlite with every migration applied. The
 * session client is the PostgREST stand-in as the caller, so row security and the membership
 * functions answer; the service role is the stand-in without one; the reports bucket is in memory.
 * What a person must not see is looked for over the whole answer (a page's element tree, a
 * response's body, a stored file's bytes, a mail's text), so a client's host, id or contact reaching
 * it in any field fails.
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { applyAllMigrations, asRole, freshDb } from '../helpers/pglite-migrations';
import { settled } from '../helpers/settled';
import { insertRow, ROWS } from '../helpers/v2-check-tables';
import {
  addSeat,
  adminOver,
  person,
  sessionOver,
  type Person,
} from '../../lib/v2/account/sites-test-support';
import { reportMailHandlers } from '../../lib/v2/mail/handlers';
import { supabaseMailLedger } from '../../lib/v2/mail/ledger';
import { memoryTransport } from '../../lib/v2/mail/memory';
import { supabaseReportMailStore } from '../../lib/v2/mail/report-mail-store';
import type { MailDeps } from '../../lib/v2/mail/send';
import { pgliteCheckReader } from '../../lib/v2/pipeline/test-support/pglite';
import type { ReportFile } from '../../lib/v2/reports/generate';
import { generateReport, supabaseReportStore } from '../../lib/v2/reports/generate-run';
import { reportWorld, type ReportWorld } from '../../lib/v2/reports/generate-test-support';

const ORIGIN = 'https://crawlmouse.com';
const SECRET = 's'.repeat(40);
const PEPPER = 'p'.repeat(40);
const CONTACT_A = 'reader-a@client-a.example';
const CONTACT_B = 'reader-b@client-b.example';

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  cookies: new Map<string, string>(),
  objects: new Map<string, ReportFile>(),
  signed: [] as string[],
  admins: 0,
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      h.cookies.has(name) ? { name, value: h.cookies.get(name)! } : undefined,
    getAll: () => [...h.cookies].map(([name, value]) => ({ name, value })),
  }),
  headers: async () => new Headers({ 'x-crawlmouse-v2-rewrite': '1' }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error('redirect ' + to), { digest: 'NEXT_REDIRECT;' + to });
  },
  notFound: () => {
    throw Object.assign(new Error('not found'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' });
  },
}));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => sessionOver(h.db, h.user),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    h.admins += 1;
    const admin = adminOver(h.db);
    return {
      from: (table: string) => admin.from(table),
      rpc: (fn: string, args?: object) => admin.rpc(fn, args),
      storage: {
        from: () => ({
          upload: async (path: string, bytes: Uint8Array, opts?: { contentType?: string }) => {
            h.objects.set(path, {
              bytes: new Uint8Array(bytes),
              contentType: opts?.contentType ?? '',
            } as ReportFile);
            return { data: { path }, error: null };
          },
          remove: async (paths: string[]) => {
            for (const p of paths) h.objects.delete(p);
            return { data: null, error: null };
          },
          createSignedUrl: async (path: string, seconds: number) => {
            h.signed.push(path + '?' + seconds);
            return {
              data: { signedUrl: 'https://storage.test/reports/' + path + '?signed' },
              error: null,
            };
          },
          download: async (path: string) => {
            const file = h.objects.get(path);
            return file === undefined
              ? { data: null, error: { message: 'not found' } }
              : { data: new Blob([file.bytes as BlobPart]), error: null };
          },
        }),
      },
    };
  },
}));
vi.mock('@/lib/v2/reports/generate-run', async (original) => ({
  ...(await original<typeof import('@/lib/v2/reports/generate-run')>()),
  supabaseReportBucket: () => ({
    async put(path: string, file: ReportFile) {
      h.objects.set(path, file);
    },
    async remove(path: string) {
      h.objects.delete(path);
    },
    async signedUrl(path: string, seconds: number) {
      h.signed.push(path + '?' + seconds);
      return 'https://storage.test/reports/' + path + '?signed';
    },
  }),
}));
vi.mock('@/lib/v2/pipeline/load', async (original) => ({
  ...(await original<typeof import('@/lib/v2/pipeline/load')>()),
  supabaseCheckReader: () => pgliteCheckReader(h.db),
}));
vi.mock('../../../../inngest/client', () => ({ inngest: { send: async () => ({ ids: ['x'] }) } }));

import AgencyPage from '@/app/agency/(list)/page';
import ClientPage from '@/app/agency/clients/[siteId]/page';
import BeforeAfterPage from '@/app/agency/clients/[siteId]/before-after/page';
import ClientReportsPage from '@/app/agency/reports/page';
import { readAudit } from '@/app/audit/[id]/_lib/access';
import DashboardPage from '@/app/dashboard/v2/page';
import { GET as DOWNLOAD } from '@/app/api/report-files/[id]/download/route';
import { DELETE as REVOKE_SHARE, POST as SHARE } from '@/app/api/report-files/[id]/share/route';
import { PUT as PUT_SCHEDULE } from '@/app/api/report-files/schedules/site/[siteId]/route';
import { POST as MAKE_REPORT } from '@/app/api/reports/route';
import { POST as RECHECK } from '@/app/api/sites/[id]/checks/route';
import { PATCH as EDIT_SITE } from '@/app/api/sites/[id]/route';
import ReportsPage from '@/app/reports/(list)/page';
import ReportProofPage from '@/app/reports/[id]/page';
import { GET as OPEN_LINK } from '@/app/s/[token]/route';
import SitePage from '@/app/sites/[id]/page';

let w: ReportWorld;
/** A developer whose seat covers client B only. */
let devB: Person;
/** An unscoped account manager who makes share links, removed later in the suite. */
let leaver: Person;
let leaverSeat: string;

interface Site {
  id: string;
  host: string;
  check: string;
  contact: string;
}
let A: Site;
let B: Site;

/** Reports made through POST /api/reports by the owner, with real stored files. */
const made = {
  pdfA: '',
  csvA: '',
  pdfB: '',
  csvB: '',
  proofA: '',
};

beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
  w = await reportWorld(h.db);
  devB = w.outOfScope;
  leaver = await person(h.db, 'leaver');
  leaverSeat = await addSeat(h.db, w.accountId, leaver, 'account_manager');
  const hostOf = async (id: string) =>
    (await h.db.query<{ host: string }>('select host from public.sites where id = $1', [id]))
      .rows[0]!.host;
  A = { id: w.site.id, host: await hostOf(w.site.id), check: w.site.first, contact: CONTACT_A };
  B = { id: w.other.id, host: await hostOf(w.other.id), check: w.other.check, contact: CONTACT_B };
  await h.db.query("update public.accounts set name = 'Summit Digital' where id = $1", [
    w.accountId,
  ]);
  for (const s of [A, B]) {
    await h.db.query('select public.set_client($1, $2, $3::jsonb)', [
      s.id,
      w.accountId,
      JSON.stringify({ client_contact_email: s.contact }),
    ]);
  }
  // Client B's check gets client A's measured columns, so B's reports can be built too; its rows
  // stay its own (its site, its host).
  const cols = (
    await h.db.query<{ column_name: string }>(
      "select column_name from information_schema.columns where table_schema = 'public' and table_name = 'checks' and is_generated = 'NEVER'",
    )
  ).rows.map((r) => r.column_name);
  const measured = cols.filter(
    (c) =>
      ![
        'id',
        'site_id',
        'created_at',
        'queued_at',
        'started_at',
        'finished_at',
        'previous_check_id',
      ].includes(c),
  );
  await h.db.query(
    'update public.checks b set ' +
      measured.map((c) => c + ' = a.' + c).join(', ') +
      ' from public.checks a where a.id = $1 and b.id = $2',
    [w.site.first, w.other.check],
  );
  await h.db.query(
    'update public.checks b set ' +
      measured.map((c) => c + ' = a.' + c).join(', ') +
      ' from public.checks a where a.id = $1 and b.id = $2',
    [w.site.first, w.stranger.check],
  );
  for (const s of [A, B]) {
    await insertRow(h.db, 'usage_events', ROWS.usage_events(randomUUID(), w.accountId, s.check));
  }
  await insertRow(
    h.db,
    'usage_events',
    ROWS.usage_events(randomUUID(), w.stranger.accountId, w.stranger.check),
  );
  await setupReports();
}, 300_000);
afterAll(async () => {
  await h.db?.close();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

function env() {
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('V2_PIPELINE', '1');
  vi.stubEnv('NEXT_PUBLIC_BASE_URL', ORIGIN);
  vi.stubEnv('CRAWL_PAUSED', '');
}

/** Signed in as p (null: signed out), acting in the agency account through the switcher. */
function as(p: Pick<Person, 'id' | 'email'> | null, account: string | null = w.accountId) {
  env();
  h.user = p && { id: p.id, email: p.email };
  h.cookies.clear();
  if (p && account) h.cookies.set('cm_account', account);
  h.signed.length = 0;
  h.admins = 0;
}

function request(method: string, path: string, body?: unknown) {
  return new Request(ORIGIN + path, {
    method,
    headers: {
      origin: ORIGIN,
      'x-forwarded-for': '203.0.113.9',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
const byId = (id: string) => ({ params: Promise.resolve({ id }) });
const bySite = (siteId: string) => ({ params: Promise.resolve({ siteId }) });

type Outcome = { kind: 'status'; status: number; text: string } | { kind: 'throw'; digest: string };

async function outcomeOf(run: () => Promise<Response | unknown>): Promise<Outcome> {
  try {
    const r = await run();
    if (r instanceof Response) return { kind: 'status', status: r.status, text: await r.text() };
    // With what the page streams after its first screen.
    return { kind: 'status', status: 200, text: treeStrings(await settled(r)).join('\n') };
  } catch (e) {
    const digest = (e as { digest?: string }).digest;
    if (!digest) throw e;
    return { kind: 'throw', digest };
  }
}

/** Every string in a value, at any depth (element props included); functions are skipped. */
function treeStrings(v: unknown, out: string[] = [], seen = new Set<unknown>()): string[] {
  if (typeof v === 'string') out.push(v);
  else if (v && typeof v === 'object' && !seen.has(v)) {
    seen.add(v);
    for (const x of Object.values(v)) treeStrings(x, out, seen);
  }
  return out;
}

const pathOf = async (reportId: string) =>
  (
    await h.db.query<{ storage_path: string }>(
      'select storage_path from public.reports where id = $1',
      [reportId],
    )
  ).rows[0]!.storage_path;

async function makeReport(body: Record<string, unknown>): Promise<string> {
  as(w.owner);
  const res = await MAKE_REPORT(request('POST', '/api/reports', body));
  const text = await res.text();
  if (res.status !== 201) {
    const rows = (
      await h.db.query(
        'select failed_reason, file_state from public.reports order by created_at desc limit 1',
      )
    ).rows;
    console.log('FAILED ROW', JSON.stringify(rows));
  }
  if (res.status !== 201)
    throw new Error('make report ' + JSON.stringify(body) + ': ' + res.status + ' ' + text);
  return (JSON.parse(text) as { reportId: string }).reportId;
}

async function setupReports() {
  made.pdfA = await makeReport({ kind: 'audit_pdf', siteId: A.id, checkId: A.check });
  made.csvA = await makeReport({
    kind: 'raw_export',
    format: 'csv',
    siteId: A.id,
    checkId: A.check,
  });
  made.csvB = await makeReport({
    kind: 'raw_export',
    format: 'csv',
    siteId: B.id,
    checkId: B.check,
  });
  made.pdfB = await makeReport({ kind: 'audit_pdf', siteId: B.id, checkId: B.check });
  made.proofA = await makeReport({
    kind: 'compare',
    siteId: A.id,
    checkId: w.site.second,
    previousCheckId: w.site.first,
  });
  for (const id of Object.values(made))
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('setup: ' + id);
}

describe('setup: the owner makes each client a PDF, a CSV and (client A) a proof page', () => {
  it('made them, each stored', async () => {
    for (const id of Object.values(made)) {
      const row = (
        await h.db.query<{ file_state: string }>(
          'select file_state from public.reports where id = $1',
          [id],
        )
      ).rows[0];
      expect(row?.file_state).toBe('stored');
    }
  });
});

// ---------------------------------------------------------------------------------------------
// The people, the resources and the matrix.

type Who = 'owner' | 'manager' | 'devA' | 'devB' | 'removed' | 'outsider' | 'signedOut';
const PEOPLE: readonly Who[] = [
  'owner',
  'manager',
  'devA',
  'devB',
  'removed',
  'outsider',
  'signedOut',
];
const personFor = (who: Who): Person | null =>
  ({
    owner: w.owner,
    manager: w.manager,
    devA: w.developer,
    devB,
    removed: w.removed,
    outsider: w.stranger,
    signedOut: null,
  })[who];

/** Whether a person's seat covers each client: the owner and the manager both, a developer one. */
const COVERS: Record<Who, [a: boolean, b: boolean]> = {
  owner: [true, true],
  manager: [true, true],
  devA: [true, false],
  devB: [false, true],
  removed: [false, false],
  outsider: [false, false],
  signedOut: [false, false],
};
/** Whether seat_may lets the person share or schedule: the owner and account managers. */
const MAY_MANAGE: Record<Who, boolean> = {
  owner: true,
  manager: true,
  devA: false,
  devB: false,
  removed: false,
  outsider: false,
  signedOut: false,
};

type SiteKey = 'A' | 'B';
const site = (k: SiteKey) => (k === 'A' ? A : B);
const other = (k: SiteKey) => (k === 'A' ? B : A);
const covers = (who: Who, k: SiteKey) => COVERS[who][k === 'A' ? 0 : 1];

/** What an answer was: a status, a page rendered, a 404 page, or the sign-in redirect. */
type Answer = 'ok' | 'rendered' | '401' | '403' | '404' | 'signin' | string;

function answerOf(o: Outcome, okStatuses: readonly number[]): Answer {
  if (o.kind === 'throw') {
    if (o.digest.includes('NEXT_REDIRECT') && o.digest.includes('/login')) return 'signin';
    if (o.digest.includes('404')) return '404';
    return 'throw ' + o.digest;
  }
  if (okStatuses.includes(o.status)) return o.status === 200 ? 'rendered-or-200' : String(o.status);
  return String(o.status);
}

/** The marks of a client: its host, its id, its check and its contact. */
const marksOf = (s: Site) => [s.host, s.id, s.check, s.contact];
const mentions = (text: string, s: Site) => marksOf(s).some((m) => text.includes(m));

interface Resource {
  name: string;
  group: 'sites' | 'checks' | 'reports' | 'share links' | 'downloads' | 'schedules';
  /** Which client the resource belongs to, or null for a list of both. */
  of: SiteKey | null;
  run: () => Promise<Outcome>;
  /** Statuses that mean the action was allowed. */
  ok: readonly number[];
}

const WEEKLY = {
  cadence: 'weekly',
  isoWeekday: 1,
  timeLocal: '09:00',
  timezone: 'UTC',
  sendWhenUnchanged: false,
};

const listPage = (open: () => Promise<unknown>) => () => outcomeOf(open);
const detailPage = (open: () => Promise<unknown>) => () => outcomeOf(open);

function resources(): Resource[] {
  const per = (k: SiteKey) => {
    const s = site(k);
    const pdf = k === 'A' ? made.pdfA : made.pdfB;
    const csv = k === 'A' ? made.csvA : made.csvB;
    const list: Resource[] = [
      {
        name: 'site page /sites/[id] of client ' + k,
        group: 'sites',
        of: k,
        ok: [200],
        run: detailPage(() =>
          SitePage({ params: Promise.resolve({ id: s.id }), searchParams: Promise.resolve({}) }),
        ),
      },
      {
        name: 'client page /agency/clients/[siteId] of client ' + k,
        group: 'sites',
        of: k,
        ok: [200],
        run: detailPage(() =>
          ClientPage({
            params: Promise.resolve({ siteId: s.id }),
            searchParams: Promise.resolve({}),
          }),
        ),
      },
      {
        name: 'before and after /agency/clients/[siteId]/before-after of client ' + k,
        group: 'sites',
        of: k,
        ok: [200],
        run: detailPage(() =>
          BeforeAfterPage({
            params: Promise.resolve({ siteId: s.id }),
            searchParams: Promise.resolve({}),
          }),
        ),
      },
      {
        name: 'edit site PATCH /api/sites/[id] of client ' + k,
        group: 'sites',
        of: k,
        ok: [200, 403],
        run: () =>
          outcomeOf(() => EDIT_SITE(request('PATCH', '/x', { schedule: 'none' }), byId(s.id))),
      },
      {
        name: 're-check POST /api/sites/[id]/checks of client ' + k,
        group: 'checks',
        of: k,
        ok: [202],
        run: () => outcomeOf(() => RECHECK(request('POST', '/x', {}), byId(s.id))),
      },
      {
        name: 'check read (the /audit/[id] pages) of client ' + k,
        group: 'checks',
        of: k,
        ok: [200],
        run: async () => {
          const r = await readAudit(s.check, 'none');
          return r === null
            ? { kind: 'throw', digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }
            : { kind: 'status', status: 200, text: treeStrings(r).join('\n') };
        },
      },
      {
        name: 'make a CSV export POST /api/reports of client ' + k,
        group: 'reports',
        of: k,
        ok: [201],
        run: () =>
          outcomeOf(() =>
            MAKE_REPORT(
              request('POST', '/api/reports', {
                kind: 'raw_export',
                format: 'csv',
                siteId: s.id,
                checkId: s.check,
              }),
            ),
          ),
      },
      {
        name: 'download PDF GET /api/report-files/[id]/download of client ' + k,
        group: 'downloads',
        of: k,
        ok: [302],
        run: () => outcomeOf(() => DOWNLOAD(request('GET', '/x'), byId(pdf))),
      },
      {
        name: 'download CSV GET /api/report-files/[id]/download of client ' + k,
        group: 'downloads',
        of: k,
        ok: [302],
        run: () => outcomeOf(() => DOWNLOAD(request('GET', '/x'), byId(csv))),
      },
      {
        name: 'make share link POST /api/report-files/[id]/share of client ' + k,
        group: 'share links',
        of: k,
        ok: [201, 403],
        run: () => outcomeOf(() => SHARE(request('POST', '/x', {}), byId(pdf))),
      },
      {
        name: 'save schedule PUT /api/report-files/schedules/site/[siteId] of client ' + k,
        group: 'schedules',
        of: k,
        ok: [200, 403],
        run: () => outcomeOf(() => PUT_SCHEDULE(request('PUT', '/x', WEEKLY), bySite(s.id))),
      },
    ];
    if (k === 'A') {
      list.push({
        name: 'proof page /reports/[id] of client A',
        group: 'reports',
        of: 'A',
        ok: [200],
        run: detailPage(() => ReportProofPage({ params: Promise.resolve({ id: made.proofA }) })),
      });
    }
    return list;
  };
  return [
    {
      name: 'client list /agency',
      group: 'sites',
      of: null,
      ok: [200],
      run: listPage(() => AgencyPage({ searchParams: Promise.resolve({}) })),
    },
    {
      name: 'dashboard /dashboard/v2',
      group: 'sites',
      of: null,
      ok: [200],
      run: listPage(() => DashboardPage({ searchParams: Promise.resolve({}) } as never)),
    },
    {
      name: 'reports list /reports',
      group: 'reports',
      of: null,
      ok: [200],
      run: listPage(() => ReportsPage({ searchParams: Promise.resolve({}) })),
    },
    {
      name: 'client reports list /agency/reports (contacts and schedules)',
      group: 'schedules',
      of: null,
      ok: [200],
      run: listPage(() => ClientReportsPage({ searchParams: Promise.resolve({}) })),
    },
    ...per('A'),
    ...per('B'),
  ];
}

/**
 * The expected answer of a resource to a person, written from docs/specs/v2/31-agency.md §3: a
 * person whose seat does not cover the client gets the 404 a missing id gets (signed out, 401 on a
 * route and the sign-in page on a page); a seat that covers it but whose role may not share, schedule
 * or edit gets 403. A list page renders for every signed-in person and shows only their clients.
 */
function expected(r: Resource, who: Who): { answer: Answer; sees: [boolean, boolean] } {
  const route = /\/api\//.test(r.name) || r.name.startsWith('check read');
  if (r.of === null) {
    if (who === 'signedOut') return { answer: 'signin', sees: [false, false] };
    return { answer: 'rendered-or-200', sees: COVERS[who] };
  }
  const k = r.of;
  const sees: [boolean, boolean] = [false, false];
  if (!covers(who, k)) {
    if (who === 'signedOut') {
      return { answer: r.name.startsWith('check read') ? '404' : route ? '401' : 'signin', sees };
    }
    return { answer: '404', sees };
  }
  sees[k === 'A' ? 0 : 1] = true;
  if (/edit site|share link|schedule PUT/.test(r.name) && !MAY_MANAGE[who]) {
    return { answer: '403', sees: [false, false] };
  }
  if (/^edit site|^make a CSV|^make share|^save schedule/.test(r.name)) {
    return { answer: r.name.startsWith('make') ? '201' : 'rendered-or-200', sees: [false, false] };
  }
  if (r.name.startsWith('download')) return { answer: '302', sees: [false, false] };
  if (r.name.startsWith('re-check')) return { answer: '202', sees: [false, false] };
  if (r.name.startsWith('make a CSV')) return { answer: '201', sees: [true, true] };
  if (r.name.startsWith('make share')) return { answer: '201', sees: [true, true] };
  if (r.name.startsWith('save schedule')) return { answer: '200', sees: [false, false] };
  return { answer: 'rendered-or-200', sees };
}

describe('S-15 matrix: every person against every resource of each client', () => {
  let all: Resource[] = [];
  beforeAll(() => {
    all = resources();
  });
  const indices = Array.from({ length: 27 }, (_, i) => i);

  it('covers 27 resources', () => {
    expect(all).toHaveLength(27);
  });

  describe.each(indices)('resource #%i', (i) => {
    it.each(PEOPLE)('as %s', async (who) => {
      const r = all[i]!;
      as(personFor(who));
      const o = await r.run();
      const text = o.kind === 'status' ? o.text : '';
      let answer = answerOf(o, r.ok);
      if (o.kind === 'status' && [401, 403, 404].includes(o.status)) answer = String(o.status);
      const want = expected(r, who);
      const sees: [boolean, boolean] = [mentions(text, A), mentions(text, B)];
      expect(
        { answer, sees },
        r.name + ' as ' + who + ': ' + JSON.stringify(o).slice(0, 300),
      ).toEqual(want);
      if (answer === '401' || answer === '403' || answer === '404') expect(h.signed).toEqual([]);
    });
  });
});

// ---------------------------------------------------------------------------------------------
// Downloads and share links: what each client's file holds.

/** The text of a stored PDF: its streams inflated, each font's glyph ids mapped through its ToUnicode. */
async function pdfText(bytes: Uint8Array): Promise<string> {
  const { inflateSync } = await import('node:zlib');
  const raw = Buffer.from(bytes).toString('latin1');
  const objects = new Map<number, { dict: string; stream: string | null }>();
  const re = /(\d+) 0 obj([\s\S]*?)endobj/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    const bodyText = m[2]!;
    const s = /stream\r?\n([\s\S]*?)endstream/.exec(bodyText);
    let stream: string | null = null;
    if (s) {
      try {
        stream = inflateSync(Buffer.from(s[1]!, 'latin1')).toString('latin1');
      } catch {
        stream = s[1]!;
      }
    }
    objects.set(Number(m[1]), { dict: bodyText, stream });
  }
  // Objects packed in object streams (PDF 1.5+): unpack them too.
  for (const o of [...objects.values()]) {
    if (o.stream === null || !/\/Type\s*\/ObjStm/.test(o.dict)) continue;
    const n = Number(/\/N\s+(\d+)/.exec(o.dict)![1]);
    const first = Number(/\/First\s+(\d+)/.exec(o.dict)![1]);
    const head = o.stream.slice(0, first).trim().split(/\s+/).map(Number);
    for (let i = 0; i < n; i++) {
      const start = first + head[2 * i + 1]!;
      const end = i + 1 < n ? first + head[2 * i + 3]! : o.stream.length;
      objects.set(head[2 * i]!, { dict: o.stream.slice(start, end), stream: null });
    }
  }
  // Font resource name -> glyph id -> character.
  const fonts = new Map<string, Map<number, string>>();
  for (const o of objects.values()) {
    if (!/\/Type\s*\/Font/.test(o.dict)) continue;
    const base = /\/BaseFont\s*\/([^\s/>]+)/.exec(o.dict)?.[1];
    const tu = /\/ToUnicode\s+(\d+) 0 R/.exec(o.dict)?.[1];
    if (!base || !tu) continue;
    const cmap = objects.get(Number(tu))?.stream ?? '';
    const map = new Map<number, string>();
    for (const c of cmap.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      const to = c[2]!;
      let ch = '';
      for (let i = 0; i + 4 <= to.length; i += 4)
        ch += String.fromCharCode(parseInt(to.slice(i, i + 4), 16));
      map.set(parseInt(c[1]!, 16), ch);
    }
    fonts.set(base, map);
  }
  let out = '';
  for (const o of objects.values()) {
    if (o.stream === null || !/\bTj\b|\bTJ\b/.test(o.stream)) continue;
    let font: Map<number, string> | undefined;
    const tok =
      /\/([^\s/]+)\s+[\d.]+\s+Tf|<([0-9a-fA-F]+)>\s*Tj|\[((?:<[0-9a-fA-F]+>|[-\d.\s])*)\]\s*TJ/g;
    let t: RegExpExecArray | null;
    while ((t = tok.exec(o.stream))) {
      if (t[1] !== undefined) {
        const name = t[1];
        font = fonts.get(name) ?? [...fonts].find(([base]) => name.startsWith(base + '-'))?.[1];
        continue;
      }
      const hexes = t[2]
        ? [t[2]]
        : [...(t[3] ?? '').matchAll(/<([0-9a-fA-F]+)>/g)].map((x) => x[1]!);
      for (const hx of hexes) {
        for (let i = 0; i + 4 <= hx.length; i += 4) {
          out += font?.get(parseInt(hx.slice(i, i + 4), 16)) ?? '\uFFFD';
        }
      }
      out += '\n';
    }
  }
  return out;
}

async function storedText(reportId: string): Promise<string> {
  const path = await pathOf(reportId);
  const f = h.objects.get(path);
  if (!f) throw new Error('no stored file at ' + path);
  return path.endsWith('.pdf') ? pdfText(f.bytes) : new TextDecoder().decode(f.bytes);
}

const reportSite = async (reportId: string) =>
  (
    await h.db.query<{ site_id: string }>('select site_id from public.reports where id = $1', [
      reportId,
    ])
  ).rows[0]!.site_id;

describe('S-15 downloads: each client’s stored file holds that client alone', () => {
  it('the PDF text reader finds each client’s host in its own PDF (the checks below are not vacuous)', async () => {
    expect(await storedText(made.pdfA)).toContain(A.host);
    expect(await storedText(made.pdfB)).toContain(B.host);
  });

  it.each([
    ['PDF', 'A'],
    ['CSV', 'A'],
    ['PDF', 'B'],
    ['CSV', 'B'],
  ] as const)(
    'client %s export of client %s names its client and not the other',
    async (format, k) => {
      const id =
        k === 'A'
          ? format === 'PDF'
            ? made.pdfA
            : made.csvA
          : format === 'PDF'
            ? made.pdfB
            : made.csvB;
      const text = await storedText(id);
      expect(await reportSite(id)).toBe(site(k).id);
      expect(mentions(text, other(k))).toBe(false);
      expect(text).not.toContain(other(k).host);
    },
  );

  it('the proof page document of client A names client A and not client B', async () => {
    const text = await storedText(made.proofA);
    expect(text).toContain(A.host);
    expect(mentions(text, B)).toBe(false);
  });

  it.each(PEOPLE)(
    'a download as %s is signed for the report’s own stored object only',
    async (who) => {
      for (const [k, id] of [
        ['A', made.pdfA],
        ['B', made.csvB],
      ] as const) {
        as(personFor(who));
        const res = await DOWNLOAD(request('GET', '/x'), byId(id));
        if (covers(who, k)) {
          expect(res.status).toBe(302);
          const path = await pathOf(id);
          expect(res.headers.get('location')).toContain(path);
          expect(h.signed).toHaveLength(1);
        } else {
          expect(res.status).toBe(who === 'signedOut' ? 401 : 404);
          expect(h.signed).toEqual([]);
        }
      }
    },
  );
});

/** Makes a share link as p for a report: its token. */
async function shareAs(p: Person, reportId: string): Promise<string> {
  as(p);
  const res = await SHARE(request('POST', '/x', {}), byId(reportId));
  expect(res.status).toBe(201);
  return ((await res.json()) as { url: string }).url.slice((ORIGIN + '/s/').length);
}
const openLink = (token: string) =>
  OPEN_LINK(request('GET', '/s/' + token), { params: Promise.resolve({ token }) });

describe('S-15 share links: a client’s link opens that client’s report alone', () => {
  it('each client’s link redirects to that client’s own stored object, and a client A link never reaches client B’s file', async () => {
    const [ta, tb] = [await shareAs(w.owner, made.pdfA), await shareAs(w.owner, made.pdfB)];
    for (const [k, token, id] of [
      ['A', ta, made.pdfA],
      ['B', tb, made.pdfB],
    ] as const) {
      as(null);
      h.signed.length = 0;
      const res = await openLink(token);
      expect(res.status, k).toBe(302);
      expect(res.headers.get('location')).toContain(await pathOf(id));
      expect(res.headers.get('location')).not.toContain(
        await pathOf(k === 'A' ? made.pdfB : made.pdfA),
      );
    }
  });

  it('the link of client A’s proof page opens client A’s document, which names no other client', async () => {
    const token = await shareAs(w.manager, made.proofA);
    as(null);
    const res = await openLink(token);
    expect([302, 303]).toContain(res.status);
    const text = await storedText(made.proofA);
    expect(text).toContain(A.host);
    expect(mentions(text, B)).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// Emails: the client report mails of the two clients.

const SLOT = '2026-11-16T09:00:00.000Z';
const SAVED = '2026-11-12T12:00:00.000Z';
const answer = async (sql: string, params: unknown[]) =>
  (await h.db.query<{ r: Record<string, unknown> }>(sql, params)).rows[0]!.r;

function mailer(at: Date) {
  const admin = adminOver(h.db);
  const store = supabaseReportMailStore({
    admin,
    generate: (reportId) =>
      generateReport(
        {
          store: supabaseReportStore(admin),
          bucket: {
            async put(path, file) {
              h.objects.set(path, file);
            },
            async remove(path) {
              h.objects.delete(path);
            },
          },
          read: pgliteCheckReader(h.db),
          home: ORIGIN + '/',
        },
        reportId,
      ),
    files: {
      read: async (path) => {
        const file = h.objects.get(path);
        if (!file) throw new Error('no such object');
        return file.bytes;
      },
    },
    linkSecret: SECRET,
  });
  const transport = memoryTransport();
  const mail: MailDeps = {
    ledger: supabaseMailLedger(admin),
    transport,
    pepper: PEPPER,
    now: () => at,
    log: () => {},
  };
  return {
    h: reportMailHandlers({ mail, store, capture: async () => undefined, pauseLinks: true }),
    transport,
  };
}

/** The token of the one link in text under path. */
function tokenIn(text: string, path: string, length: number): string {
  const link = new RegExp(
    'https://crawlmouse\\.com' + path + '([A-Za-z0-9_-]{' + length + '})(?![A-Za-z0-9_/-])',
    'g',
  );
  const found = [...text.matchAll(link)];
  expect(new Set(found.map((x) => x[1])).size, path).toBe(1);
  return found[0]![1]!;
}

const clientReports: Record<SiteKey, { id: string; share: string; text: string; to: string }> = {
  A: { id: '', share: '', text: '', to: '' },
  B: { id: '', share: '', text: '', to: '' },
};

describe('S-15 emails: each client’s report mail goes to that client and holds that client alone', () => {
  beforeAll(async () => {
    const { createHash } = await import('node:crypto');
    const sha = (v: string) => createHash('sha256').update(v, 'utf8').digest('hex');
    for (const k of ['A', 'B'] as const) {
      const s = site(k);
      await h.db.query('select public.set_report_schedule($1, $2, $3::jsonb, $4)', [
        s.id,
        w.accountId,
        JSON.stringify({
          cadence: 'weekly',
          iso_weekday: 1,
          time_local: '09:00',
          timezone: 'UTC',
          send_when_unchanged: true,
        }),
        SAVED,
      ]);
      const ask = mailer(new Date('2026-11-12T12:01:00.000Z'));
      expect(await ask.h.reportConfirm(s.id, 'ask-' + k)).toBe('sent');
      const confirmMail = ask.transport.sent[0]!;
      expect(confirmMail.to).toBe(s.contact);
      expect(confirmMail.to).not.toBe(other(k).contact);
      expect(confirmMail.text).toContain(s.host);
      expect(mentions(confirmMail.text, other(k))).toBe(false);
      const token = tokenIn(confirmMail.text, '/s/confirm/', 43);
      await answer('select public.confirm_report_recipient($1, $2) r', [sha(token), SAVED]);
    }
    for (const k of ['A', 'B'] as const) {
      const s = site(k);
      const id = (
        await answer('select public.write_client_report($1, $2, $3, $2) r', [s.id, SLOT, s.check])
      ).report_id as string;
      const m = mailer(new Date('2026-11-16T09:05:00.000Z'));
      expect(await m.h.clientReport(id)).toBe('sent');
      expect(m.transport.sent).toHaveLength(1);
      const sent = m.transport.sent[0]!;
      clientReports[k] = {
        id,
        share: tokenIn(sent.text + '\n' + (sent.html ?? ''), '/s/', 22),
        text: sent.text + '\n' + (sent.html ?? '') + '\n' + sent.subject,
        to: sent.to,
      };
    }
  }, 120_000);

  it.each(['A', 'B'] as const)(
    'client %s’s report mail is addressed to its contact and names it alone',
    (k) => {
      const r = clientReports[k];
      expect(r.to).toBe(site(k).contact);
      expect(r.text).toContain(site(k).host);
      expect(mentions(r.text, other(k))).toBe(false);
    },
  );

  it.each(['A', 'B'] as const)(
    'the link in client %s’s mail opens client %s’s report, stored for its site',
    async (k) => {
      const { createHash } = await import('node:crypto');
      const sha = (v: string) => createHash('sha256').update(v, 'utf8').digest('hex');
      const r = clientReports[k];
      expect(await reportSite(r.id)).toBe(site(k).id);
      expect(
        await answer('select public.read_share_link($1, $2) r', [
          sha(r.share),
          '2026-11-17T00:00:00.000Z',
        ]),
      ).toMatchObject({ outcome: 'open', report_id: r.id, site_id: site(k).id });
      expect(r.share).not.toBe(clientReports[k === 'A' ? 'B' : 'A'].share);
      const text = await storedText(r.id);
      expect(mentions(text, other(k))).toBe(false);
    },
  );
});

// ---------------------------------------------------------------------------------------------
// Usage rows, read directly with each person's own database role.

describe('S-15 usage rows: no client role reads usage_events or calls usage_counts (S-03)', () => {
  it('the account has usage rows for both clients, read as postgres (the denials below are not vacuous)', async () => {
    const n = (
      await h.db.query<{ n: number }>(
        'select count(*)::int n from public.usage_events where account_id = $1',
        [w.accountId],
      )
    ).rows[0]!.n;
    expect(n).toBeGreaterThanOrEqual(2);
  });

  it.each([
    ['owner', 'authenticated'],
    ['manager', 'authenticated'],
    ['devA', 'authenticated'],
    ['devB', 'authenticated'],
    ['removed', 'authenticated'],
    ['outsider', 'authenticated'],
    ['signedOut', 'anon'],
  ] as const)(
    '%s (%s): reading usage_events and calling usage_counts are both refused',
    async (who, role) => {
      const p = personFor(who);
      for (const sql of ['select * from public.usage_events', 'select public.usage_counts($1)']) {
        await expect(
          asRole(h.db, role, p?.id ?? null, (tx) =>
            tx.query(sql, sql.includes('$1') ? [w.accountId] : []),
          ),
          who + ': ' + sql,
        ).rejects.toThrow(/permission denied/);
      }
    },
  );
});

// ---------------------------------------------------------------------------------------------
// A member removed: access ends with the removal, on the next request.

describe('S-15 a removed member loses access at once, across app pages, routes, share links and downloads', () => {
  /** Links the leaver made while a member: [client A pdf, client B csv, client A proof]. */
  let made_by_leaver: string[] = [];

  const reads = async (p: Person) => {
    const out: Record<string, Answer> = {};
    const pages: [string, () => Promise<unknown>][] = [
      ['/agency', () => AgencyPage({ searchParams: Promise.resolve({}) })],
      ['/reports', () => ReportsPage({ searchParams: Promise.resolve({}) })],
      ['/agency/reports', () => ClientReportsPage({ searchParams: Promise.resolve({}) })],
      ['/dashboard/v2', () => DashboardPage({ searchParams: Promise.resolve({}) } as never)],
      [
        '/sites/A',
        () =>
          SitePage({ params: Promise.resolve({ id: A.id }), searchParams: Promise.resolve({}) }),
      ],
      [
        '/sites/B',
        () =>
          SitePage({ params: Promise.resolve({ id: B.id }), searchParams: Promise.resolve({}) }),
      ],
      [
        '/agency/clients/A',
        () =>
          ClientPage({
            params: Promise.resolve({ siteId: A.id }),
            searchParams: Promise.resolve({}),
          }),
      ],
      [
        '/agency/clients/B',
        () =>
          ClientPage({
            params: Promise.resolve({ siteId: B.id }),
            searchParams: Promise.resolve({}),
          }),
      ],
      ['/reports/proofA', () => ReportProofPage({ params: Promise.resolve({ id: made.proofA }) })],
    ];
    for (const [name, open] of pages) {
      as(p);
      const o = await outcomeOf(open);
      const text = o.kind === 'status' ? o.text : '';
      out[name] =
        (o.kind === 'status'
          ? o.status === 200
            ? 'rendered'
            : String(o.status)
          : answerOf(o, [])) + (mentions(text, A) || mentions(text, B) ? ' sees-client' : '');
    }
    const routes: [string, () => Promise<Response>][] = [
      ['download A', () => DOWNLOAD(request('GET', '/x'), byId(made.pdfA))],
      ['download B', () => DOWNLOAD(request('GET', '/x'), byId(made.csvB))],
      ['share A', () => SHARE(request('POST', '/x', {}), byId(made.pdfA))],
      ['revoke share B', () => REVOKE_SHARE(request('DELETE', '/x'), byId(made.pdfB))],
      ['schedule A', () => PUT_SCHEDULE(request('PUT', '/x', WEEKLY), bySite(A.id))],
      [
        'make CSV B',
        () =>
          MAKE_REPORT(
            request('POST', '/api/reports', {
              kind: 'raw_export',
              format: 'csv',
              siteId: B.id,
              checkId: B.check,
            }),
          ),
      ],
      ['edit B', () => EDIT_SITE(request('PATCH', '/x', { schedule: 'none' }), byId(B.id))],
    ];
    for (const [name, call] of routes) {
      as(p);
      const o = await outcomeOf(call);
      out[name] = o.kind === 'status' ? String(o.status) : 'throw ' + o.digest;
      if (name.startsWith('download')) out[name] += ' signed:' + h.signed.length;
    }
    as(p);
    out['check A'] = (await readAudit(A.check, 'none')) === null ? '404' : 'read';
    return out;
  };

  it('before removal the leaver, an account manager, reads and acts on both clients', async () => {
    const before = await reads(leaver);
    expect(before).toEqual({
      '/agency': 'rendered sees-client',
      '/reports': 'rendered sees-client',
      '/agency/reports': 'rendered sees-client',
      '/dashboard/v2': 'rendered sees-client',
      '/sites/A': 'rendered sees-client',
      '/sites/B': 'rendered sees-client',
      '/agency/clients/A': 'rendered sees-client',
      '/agency/clients/B': 'rendered sees-client',
      '/reports/proofA': 'rendered sees-client',
      'download A': '302 signed:1',
      'download B': '302 signed:1',
      'share A': '201',
      'revoke share B': '200',
      'schedule A': '200',
      'make CSV B': '201',
      'edit B': '200',
      'check A': 'read',
    });
  });

  it('the next request after the owner removes the seat: every page and route refuses, and nothing of either client is shown', async () => {
    made_by_leaver = [
      await shareAs(leaver, made.pdfA),
      await shareAs(leaver, made.csvB),
      await shareAs(leaver, made.proofA),
    ];
    await h.db.query('select public.remove_seat($1, $2, now())', [leaverSeat, w.accountId]);
    const after = await reads(leaver);
    expect(after).toEqual({
      '/agency': 'rendered',
      '/reports': 'rendered',
      '/agency/reports': 'rendered',
      '/dashboard/v2': 'rendered',
      '/sites/A': '404',
      '/sites/B': '404',
      '/agency/clients/A': '404',
      '/agency/clients/B': '404',
      '/reports/proofA': '404',
      'download A': '404 signed:0',
      'download B': '404 signed:0',
      'share A': '404',
      'revoke share B': '404',
      'schedule A': '404',
      'make CSV B': '404',
      'edit B': '404',
      'check A': '404',
    });
  });

  it('share links the removed member made: they can no longer make, replace or withdraw links, and a link they made stays a bearer link for whoever holds it', async () => {
    const links = (
      await h.db.query<{ report_id: string; created_by: string | null; revoked_at: Date | null }>(
        'select report_id, created_by, revoked_at from public.share_links where created_by = $1 order by created_at',
        [leaver.id],
      )
    ).rows;
    expect(links.length).toBeGreaterThanOrEqual(3);
    // Removing the seat does not withdraw the links it made: a share link is opened by its token,
    // by the client it was sent to, and is withdrawn with "Withdraw link" (or by replacing it).
    as(leaver);
    expect((await REVOKE_SHARE(request('DELETE', '/x'), byId(made.pdfA))).status).toBe(404);
    expect((await SHARE(request('POST', '/x', {}), byId(made.pdfA))).status).toBe(404);
    for (const token of made_by_leaver) {
      as(null);
      const res = await openLink(token);
      expect([302, 303]).toContain(res.status);
    }
    // The owner withdraws the link of client A's PDF: it is gone for everyone, the removed member included.
    as(w.owner);
    expect((await REVOKE_SHARE(request('DELETE', '/x'), byId(made.pdfA))).status).toBe(200);

    as(leaver);
    expect((await openLink(made_by_leaver[0]!)).status).toBe(410);
  });

  it('a removed member’s own database role reads none of the account’s rows', async () => {
    for (const table of ['sites', 'checks', 'reports', 'report_schedules', 'share_links']) {
      const rows = await asRole(h.db, 'authenticated', leaver.id, async (tx) => {
        try {
          return (await tx.query('select * from public.' + table)).rows;
        } catch (e) {
          return 'denied: ' + String(e);
        }
      });
      if (Array.isArray(rows)) {
        const text = JSON.stringify(rows);
        expect(mentions(text, A) || mentions(text, B), table).toBe(false);
      } else {
        expect(rows).toMatch(/denied/);
      }
    }
  });
});
