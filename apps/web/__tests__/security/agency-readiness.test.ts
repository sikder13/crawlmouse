/**
 * S-539: Agency readiness, on PGlite with every migration applied.
 *
 * 1. Client separation between two agencies. North and South are both on the Agency plan, each with
 *    a client, a contact, a schedule, a PDF, a CSV, a proof page and a share link. Each owner asks
 *    for what the other holds, by its real id, through the pages, the routes and their own database
 *    role. `agency-isolation.test.ts` covers the seats inside one agency; its outsider is on Free.
 * 2. The Agency screens at work: South's client matrix and client page as rendered HTML, then one
 *    scheduled client report from the form's routes to the page its contact opens.
 *
 * The session client is the PostgREST stand-in as the caller, so row security and the membership
 * functions answer; the service role is the stand-in without one. The bucket, the mail transport
 * and the Inngest client are in memory: nothing leaves the test.
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  addSeat,
  adminOver,
  keptSite,
  person,
  sessionOver,
  type Person,
} from '../../lib/v2/account/sites-test-support';
import { runDueSchedules } from '../../lib/v2/agency/schedules-run';
import {
  inngestClientReportMail,
  supabaseScheduleRunStore,
} from '../../lib/v2/agency/schedules-store';
import { agencyAccount } from '../../lib/v2/agency/test-support';
import { reportMailHandlers } from '../../lib/v2/mail/handlers';
import { supabaseMailLedger } from '../../lib/v2/mail/ledger';
import { memoryTransport } from '../../lib/v2/mail/memory';
import { supabaseReportMailStore } from '../../lib/v2/mail/report-mail-store';
import { pgliteCheckReader } from '../../lib/v2/pipeline/test-support/pglite';
import type { ReportFile } from '../../lib/v2/reports/generate';
import { generateReport, supabaseReportStore } from '../../lib/v2/reports/generate-run';
import { reportWorld } from '../../lib/v2/reports/generate-test-support';
import { applyAllMigrations, asRole, freshDb } from '../helpers/pglite-migrations';
import { settled } from '../helpers/settled';
import { insertRow, ROWS } from '../helpers/v2-check-tables';

const ORIGIN = 'https://crawlmouse.com';

interface SentEvent {
  id: string;
  name: string;
  data: Record<string, string>;
}

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  cookies: new Map<string, string>(),
  objects: new Map<string, ReportFile>(),
  /** Each object a signed address was made for. */
  signed: [] as string[],
  /** Each event handed to Inngest. */
  events: [] as unknown[],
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
  // The site page's watch on a check takes the router to load the page again once the check ends.
  useRouter: () => ({ refresh: () => {} }),
}));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => sessionOver(h.db, h.user),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const admin = adminOver(h.db);
    return {
      from: (table: string) => admin.from(table),
      rpc: (fn: string, args?: object) => admin.rpc(fn, args),
      storage: {
        from: () => ({
          createSignedUrl: async (path: string) => {
            h.signed.push(path);
            return { data: { signedUrl: 'https://storage.test/' + path }, error: null };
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
  supabaseReportBucket: () => bucket,
}));
vi.mock('@/lib/v2/pipeline/load', async (original) => ({
  ...(await original<typeof import('@/lib/v2/pipeline/load')>()),
  supabaseCheckReader: () => pgliteCheckReader(h.db),
}));
vi.mock('../../../../inngest/client', () => ({
  inngest: {
    send: async (event: unknown) => {
      h.events.push(event);
      return { ids: ['x'] };
    },
  },
}));

import AgencyPage from '@/app/agency/(list)/page';
import ClientPage from '@/app/agency/clients/[siteId]/page';
import ClientReportsPage from '@/app/agency/reports/page';
import { POST as CONFIRM_RECIPIENT } from '@/app/api/report-files/confirm/route';
import { GET as DOWNLOAD } from '@/app/api/report-files/[id]/download/route';
import { DELETE as REVOKE_SHARE, POST as SHARE } from '@/app/api/report-files/[id]/share/route';
import {
  DELETE as CLEAR_SCHEDULE,
  PUT as PUT_SCHEDULE,
} from '@/app/api/report-files/schedules/site/[siteId]/route';
import { PATCH as EDIT_CLIENT } from '@/app/api/report-files/schedules/site/[siteId]/client/route';
import { POST as ASK_AGAIN } from '@/app/api/report-files/schedules/site/[siteId]/confirm/route';
import { POST as RESUME } from '@/app/api/report-files/schedules/site/[siteId]/resume/route';
import { POST as MAKE_REPORT } from '@/app/api/reports/route';
import { POST as SWITCH } from '@/app/api/seats/switch/route';
import { POST as RECHECK } from '@/app/api/sites/[id]/checks/route';
import { PATCH as EDIT_SITE } from '@/app/api/sites/[id]/route';
import DashboardPage from '@/app/dashboard/v2/page';
import ReportsPage from '@/app/reports/(list)/page';
import ReportProofPage from '@/app/reports/[id]/page';
import { GET as LAND_CONFIRM } from '@/app/s/confirm/[token]/route';
import { GET as OPEN_LINK } from '@/app/s/[token]/route';
import SharedProofPage from '@/app/s/view/[reportId]/page';
import SitePage from '@/app/sites/[id]/page';

const bucket = {
  async put(path: string, file: ReportFile) {
    h.objects.set(path, file);
  },
  async remove(path: string) {
    h.objects.delete(path);
  },
  async signedUrl(path: string) {
    h.signed.push(path);
    return 'https://storage.test/' + path;
  },
};

interface Agency {
  name: string;
  accountId: string;
  owner: Person;
  client: { id: string; host: string; check: string; contact: string };
  pdf: string;
  csv: string;
  proof: string;
  /** The token of the proof page's share link. */
  link: string;
}

let north: Agency;
let south: Agency;
/** South's second client, whose report is scheduled in the second half: no contact, no schedule. */
let harbor: { id: string; host: string; check: string };
/** North's second client: its site's id and its check's. */
let northSecond: string[];
/** A developer with a seat on both agencies. */
let freelancer: Person;

const SIDES = ['North', 'South'] as const;
type Side = (typeof SIDES)[number];
const agencyOf = (side: Side) => (side === 'North' ? north : south);
const otherOf = (side: Side) => (side === 'North' ? south : north);

const one = async <T>(sql: string, params: unknown[]) =>
  (await h.db.query<T>(sql, params)).rows[0]!;

/** Signed in as `p` (null: signed out), the switcher's cookie naming `account`. */
function as(p: Pick<Person, 'id' | 'email'> | null, account: string | null = null) {
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('V2_PIPELINE', '1');
  vi.stubEnv('NEXT_PUBLIC_BASE_URL', ORIGIN);
  vi.stubEnv('CRAWL_PAUSED', '');
  h.user = p && { id: p.id, email: p.email };
  h.cookies.clear();
  if (account) h.cookies.set('cm_account', account);
  h.signed.length = 0;
}

const request = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request(ORIGIN + '/x', {
    method,
    headers: {
      origin: ORIGIN,
      'x-forwarded-for': '203.0.113.9',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const byId = (id: string) => ({ params: Promise.resolve({ id }) });
const bySite = (siteId: string) => ({ params: Promise.resolve({ siteId }) });
const byToken = (token: string) => ({ params: Promise.resolve({ token }) });
const search = (q: Record<string, string> = {}) => ({ searchParams: Promise.resolve(q) });

/** A page's document, with what it streams after its first screen. */
const html = async (page: Promise<unknown>) =>
  renderToStaticMarkup((await settled(await page)) as ReactElement);
const NOT_FOUND = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };

const WEEKLY = {
  cadence: 'weekly',
  isoWeekday: 1,
  timeLocal: '09:00',
  timezone: 'UTC',
  sendWhenUnchanged: true,
};

async function made(a: { owner: Person; accountId: string }, body: object): Promise<string> {
  as(a.owner, a.accountId);
  const res = await MAKE_REPORT(request('POST', body));
  const answer = (await res.json()) as { reportId: string };
  if (res.status !== 201) {
    const why = await h.db.query('select kind, failed_reason from public.reports where id = $1', [
      answer.reportId,
    ]);
    throw new Error(`${res.status} ${JSON.stringify([answer, why.rows])}`);
  }
  return answer.reportId;
}

async function linkOf(a: { owner: Person; accountId: string }, report: string): Promise<string> {
  as(a.owner, a.accountId);
  const res = await SHARE(request('POST', {}), byId(report));
  expect(res.status).toBe(201);
  return ((await res.json()) as { url: string }).url.slice((ORIGIN + '/s/').length);
}

beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
  const w = await reportWorld(h.db);
  await h.db.query(`update public.accounts set name = 'North Agency' where id = $1`, [w.accountId]);
  const southOwner = await person(h.db, 'south-owner');
  const southId = (await agencyAccount(h.db, southOwner, 'South Agency')).accountId;

  // The other checks take the recorded check's measured columns, so pages and reports can be made
  // from them. Their ids, sites and times stay their own.
  const own = ['id', 'site_id', 'created_at', 'queued_at', 'started_at', 'finished_at'];
  const measured = (
    await h.db.query<{ c: string }>(
      `select column_name c from information_schema.columns
        where table_schema = 'public' and table_name = 'checks' and is_generated = 'NEVER'
          and column_name <> 'previous_check_id' and not column_name = any($1)`,
      [own],
    )
  ).rows.map((r) => r.c);
  const checkOf = async (siteId: string, day: string, previous: string | null = null) => {
    const id = randomUUID();
    await insertRow(h.db, 'checks', {
      ...ROWS.checks(id, siteId),
      previous_check_id: previous,
      queued_at: `${day}T06:00:00.000Z`,
      started_at: `${day}T06:01:00.000Z`,
      finished_at: `${day}T06:20:00.000Z`,
    });
    await measure(id);
    return id;
  };
  const measure = (id: string) =>
    h.db.query(
      `update public.checks b set ${measured.map((c) => `${c} = a.${c}`).join(', ')}
         from public.checks a where a.id = $1 and b.id = $2`,
      [w.site.first, id],
    );
  // North's second client too, whose check the shared fixture writes with no measurement.
  await measure(w.other.check);
  northSecond = [w.other.id, w.other.check];
  const summit = await keptSite(h.db, southId);
  const summitFirst = await checkOf(summit.id, '2026-11-02');
  const summitSecond = await checkOf(summit.id, '2026-11-09', summitFirst);
  const second = await keptSite(h.db, southId);
  harbor = { ...second, check: await checkOf(second.id, '2026-11-09') };

  const build = async (
    name: string,
    a: { owner: Person; accountId: string },
    client: Agency['client'],
    pair: { checkId: string; previousCheckId: string },
  ): Promise<Agency> => {
    await h.db.query('select public.set_client($1, $2, $3::jsonb)', [
      client.id,
      a.accountId,
      JSON.stringify({ client_contact_email: client.contact }),
    ]);
    as(a.owner, a.accountId);
    const saved = await PUT_SCHEDULE(request('PUT', WEEKLY), bySite(client.id));
    expect(saved.status).toBe(200);
    const of = { siteId: client.id, checkId: client.check };
    const proof = await made(a, { kind: 'compare', siteId: client.id, ...pair });
    return {
      name,
      ...a,
      client,
      pdf: await made(a, { kind: 'audit_pdf', ...of }),
      csv: await made(a, { kind: 'raw_export', format: 'csv', ...of }),
      proof,
      link: await linkOf(a, proof),
    };
  };
  const { host } = await one<{ host: string }>('select host from public.sites where id = $1', [
    w.site.id,
  ]);
  north = await build(
    'North Agency',
    { owner: w.owner, accountId: w.accountId },
    { id: w.site.id, host, check: w.site.first, contact: 'reader@north-client.example' },
    { checkId: w.site.second, previousCheckId: w.site.first },
  );
  south = await build(
    'South Agency',
    { owner: southOwner, accountId: southId },
    { ...summit, check: summitSecond, contact: 'reader@south-client.example' },
    { checkId: summitSecond, previousCheckId: summitFirst },
  );
  freelancer = await person(h.db, 'freelancer');
  await addSeat(h.db, north.accountId, freelancer, 'developer', [north.client.id]);
  await addSeat(h.db, south.accountId, freelancer, 'developer', [south.client.id]);
}, 300_000);
afterAll(async () => {
  await h.db?.close();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

/** What names an agency's client data: found in an answer to the other agency, it is a leak. */
const marksOf = (a: Agency) => [
  a.name,
  a.accountId,
  a.client.id,
  a.client.host,
  a.client.check,
  a.client.contact,
  a.pdf,
  a.csv,
  a.proof,
  ...(a === south ? [harbor.id, harbor.host, harbor.check] : northSecond),
];
const leaked = (text: string, a: Agency) => marksOf(a).filter((m) => text.includes(m));

const LISTS: [string, (client: string) => Promise<unknown>][] = [
  ['the client matrix /agency', () => AgencyPage(search())],
  ['/agency/reports, asked for a client by id', (client) => ClientReportsPage(search({ client }))],
  ['/reports', () => ReportsPage(search())],
  ['/dashboard', () => DashboardPage(search() as never)],
];

const DETAILS: [string, (a: Agency) => Promise<unknown>][] = [
  ['client page', (a) => ClientPage({ ...bySite(a.client.id), ...search() })],
  ['site page', (a) => SitePage({ ...byId(a.client.id), ...search() })],
  ['proof page', (a) => ReportProofPage(byId(a.proof))],
];

/** Each route on what `a` holds, and the status its own owner gets (null: not asked of the owner). */
const ROUTES: [string, number | null, (a: Agency) => Promise<Response>][] = [
  ['download the PDF', 302, (a) => DOWNLOAD(request('GET'), byId(a.pdf))],
  ['download the CSV', 302, (a) => DOWNLOAD(request('GET'), byId(a.csv))],
  ['make a share link', 201, (a) => SHARE(request('POST', {}), byId(a.pdf))],
  ['withdraw a share link', 200, (a) => REVOKE_SHARE(request('DELETE'), byId(a.pdf))],
  ['save the schedule', 200, (a) => PUT_SCHEDULE(request('PUT', WEEKLY), bySite(a.client.id))],
  [
    'change the contact',
    200,
    (a) => EDIT_CLIENT(request('PATCH', { clientName: 'Renamed' }), bySite(a.client.id)),
  ],
  ['ask the contact again', 200, (a) => ASK_AGAIN(request('POST', {}), bySite(a.client.id))],
  // The owner's own schedule is not paused, so there is nothing to resume.
  ['resume the schedule', 409, (a) => RESUME(request('POST', {}), bySite(a.client.id))],
  [
    'make a report',
    201,
    (a) =>
      MAKE_REPORT(
        request('POST', {
          kind: 'raw_export',
          format: 'csv',
          siteId: a.client.id,
          checkId: a.client.check,
        }),
      ),
  ],
  [
    'edit the site',
    200,
    (a) => EDIT_SITE(request('PATCH', { schedule: 'none' }), byId(a.client.id)),
  ],
  ['switch into the account', 200, (a) => SWITCH(request('POST', { accountId: a.accountId }))],
  // These two would change what the tests after them read.
  ['remove the schedule', null, (a) => CLEAR_SCHEDULE(request('DELETE'), bySite(a.client.id))],
  ['run a check', null, (a) => RECHECK(request('POST', {}), byId(a.client.id))],
];

/** Every row the agency's account holds in the tables a client's data is in, as postgres. */
async function rowsOf(a: Agency): Promise<string> {
  const out: Record<string, unknown> = {};
  for (const [table, where] of [
    ['sites', 'account_id = $1'],
    ['reports', 'account_id = $1'],
    ['report_schedules', 'account_id = $1'],
    ['checks', 'site_id in (select id from public.sites where account_id = $1)'],
    ['share_links', 'report_id in (select id from public.reports where account_id = $1)'],
  ]) {
    const { rows } = await h.db.query(
      `select to_jsonb(t) r from public.${table} t where ${where} order by to_jsonb(t)::text`,
      [a.accountId],
    );
    expect(rows.length, table).toBeGreaterThan(0);
    out[table!] = rows;
  }
  return JSON.stringify(out);
}

describe.each(SIDES)(
  'client separation: the owner of %s Agency against the other agency',
  (side) => {
    it.each(LISTS)(
      '%s lists their own client and nothing of the other agency',
      async (_name, open) => {
        const [me, them] = [agencyOf(side), otherOf(side)];
        as(me.owner, me.accountId);
        const text = await html(open(them.client.id));
        expect(text).toContain(me.client.host);
        expect(leaked(text, them)).toEqual([]);
      },
    );

    it.each(LISTS)(
      '%s, the cookie naming the other agency, shows nothing of it',
      async (_n, open) => {
        const [me, them] = [agencyOf(side), otherOf(side)];
        as(me.owner, them.accountId);
        expect(leaked(await html(open(them.client.id)), them)).toEqual([]);
      },
    );

    it.each(DETAILS)(
      'the %s: their own opens, the other agency’s is a 404',
      async (_name, open) => {
        const [me, them] = [agencyOf(side), otherOf(side)];
        as(me.owner, me.accountId);
        const own = await html(open(me));
        expect(own).toContain(me.client.host);
        expect(leaked(own, them)).toEqual([]);
        for (const account of [me.accountId, them.accountId]) {
          as(me.owner, account);
          await expect(open(them)).rejects.toMatchObject(NOT_FOUND);
        }
      },
    );

    it.each(ROUTES)(
      '%s: the other agency’s is a 404 that changes nothing',
      async (_n, _own, call) => {
        const [me, them] = [agencyOf(side), otherOf(side)];
        const before = await rowsOf(them);
        h.events.length = 0;
        for (const account of [me.accountId, them.accountId]) {
          as(me.owner, account);
          const res = await call(them);
          expect(res.status).toBe(404);
          expect(leaked(await res.text(), them)).toEqual([]);
          expect(res.headers.get('location')).toBeNull();
          expect(res.headers.get('set-cookie')).toBeNull();
        }
        expect(h.signed).toEqual([]);
        expect(h.events).toEqual([]);
        expect(await rowsOf(them)).toBe(before);
      },
    );

    it('a report on their own client cannot be made from the other agency’s check', async () => {
      const [me, them] = [agencyOf(side), otherOf(side)];
      const before = await rowsOf(me);
      for (const body of [
        { kind: 'audit_pdf', checkId: them.client.check },
        { kind: 'compare', checkId: me.client.check, previousCheckId: them.client.check },
      ]) {
        as(me.owner, me.accountId);
        const res = await MAKE_REPORT(request('POST', { siteId: me.client.id, ...body }));
        expect(res.status, body.kind).toBe(404);
      }
      expect(await rowsOf(me)).toBe(before);
    });

    it('their share link opens their own report, and does not open the other agency’s', async () => {
      const [me, them] = [agencyOf(side), otherOf(side)];
      as(null);
      const res = await OPEN_LINK(request('GET'), byToken(me.link));
      expect([302, 303]).toContain(res.status);
      expect(res.headers.get('location')).toContain(`/s/view/${me.proof}`);
      h.cookies.set('cm_share', me.link);
      const text = await html(SharedProofPage({ params: Promise.resolve({ reportId: me.proof }) }));
      expect(text).toContain(me.client.host);
      expect(leaked(text, them)).toEqual([]);
      await expect(
        SharedProofPage({ params: Promise.resolve({ reportId: them.proof }) }),
      ).rejects.toMatchObject(NOT_FOUND);
    });

    it('their own database role reads their rows and none of the other agency’s', async () => {
      const [me, them] = [agencyOf(side), otherOf(side)];
      const columns: Record<string, string> = {
        accounts: 'id, name',
        sites: 'id, host, client_contact_email',
        checks: 'id, site_id',
        reports: 'id, account_id, site_id, recipient_email',
        report_schedules: 'site_id, account_id',
        seats: 'id, account_id',
      };
      for (const [table, list] of Object.entries(columns)) {
        const { rows } = await asRole(h.db, 'authenticated', me.owner.id, (tx) =>
          tx.query(`select ${list} from public.${table}`),
        );
        const text = JSON.stringify(rows);
        expect(leaked(text, me), table).not.toEqual([]);
        expect(leaked(text, them), table).toEqual([]);
      }
      // The hashes of the links are read by no client role.
      await expect(
        asRole(h.db, 'authenticated', me.owner.id, (tx) =>
          tx.query('select token_hash from public.share_links'),
        ),
      ).rejects.toThrow(/permission denied/);
    });

    it('a developer with a seat on both sees this agency’s client alone while acting in it', async () => {
      const [me, them] = [agencyOf(side), otherOf(side)];
      as(freelancer, me.accountId);
      const text = await html(AgencyPage(search()));
      expect(text).toContain(me.client.host);
      // The switcher names both accounts; the other's client is not on the page.
      for (const mark of [them.client.id, them.client.host, them.client.contact]) {
        expect(text).not.toContain(mark);
      }
    });

    // Last: these act on the agency's own rows, and show that the 404s above were for real ids.
    it.each(ROUTES.filter(([, own]) => own !== null))(
      '%s: their own is answered %i',
      async (_name, own, call) => {
        const me = agencyOf(side);
        as(me.owner, me.accountId);
        expect((await call(me)).status).toBe(own);
      },
    );
  },
);

// ---------------------------------------------------------------------------------------------
// The screens at work, for South, an account of kind `agency`.

/** The row of `host` in the page's tables, tags dropped. */
function rowText(page: string, host: string): string {
  const row = [...page.matchAll(/<tr[\s>][\s\S]*?<\/tr>/g)].map((m) => m[0]);
  const found = row.filter((r) => r.includes(host));
  expect(found, `one row for ${host}`).toHaveLength(1);
  return found[0]!.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
}

/** The one token under `path` in a mail. */
function tokenIn(text: string, path: string, length: number): string {
  const found = [
    ...text.matchAll(
      new RegExp(`https://crawlmouse\\.com${path}([\\w-]{${length}})(?![\\w/-])`, 'g'),
    ),
  ].map((m) => m[1]!);
  expect(new Set(found).size, path).toBe(1);
  return found[0]!;
}

function mailer() {
  const admin = adminOver(h.db);
  const transport = memoryTransport();
  const handlers = reportMailHandlers({
    mail: {
      ledger: supabaseMailLedger(admin),
      transport,
      pepper: 'p'.repeat(40),
      now: () => new Date(),
      log: () => {},
    },
    store: supabaseReportMailStore({
      admin,
      generate: (reportId) =>
        generateReport(
          {
            store: supabaseReportStore(admin),
            bucket,
            read: pgliteCheckReader(h.db),
            home: ORIGIN + '/',
          },
          reportId,
        ),
      files: { read: async (path) => h.objects.get(path)!.bytes },
      linkSecret: 's'.repeat(40),
    }),
    capture: async () => undefined,
    pauseLinks: true,
  });
  return { handlers, transport };
}

const run = () =>
  runDueSchedules({
    store: supabaseScheduleRunStore(adminOver(h.db)),
    mail: inngestClientReportMail(),
    capture: async () => undefined,
    now: () => new Date(),
  });
const sentEvents = (name: string) => (h.events as SentEvent[]).filter((e) => e.name === name);

describe('the Agency workspace', () => {
  const CONTACT = 'owner@harbor-client.example';
  const actAsSouth = () => as(south.owner, south.accountId);

  it('the client matrix lists each client with its grades and a link to its page', async () => {
    actAsSouth();
    const page = await html(AgencyPage(search()));
    for (const client of [south.client, harbor]) {
      expect(page).toContain(`href="/agency/clients/${client.id}"`);
      // Both grade cells, as the client's own check holds them: the recorded check withholds AI. Each
      // cell's text starts with its column's name, which a phone draws.
      const { grade, withheld } = await one<{ grade: string; withheld: boolean }>(
        `select technical_seo ->> 'grade' grade, (ai_readability ->> 'withheld')::boolean withheld
           from public.checks where id = $1`,
        [client.check],
      );
      expect(withheld).toBe(true);
      expect(rowText(page, client.host)).toMatch(
        new RegExp(` Technical SEO ${grade.replace('+', '\\+')} [\\d.]+ AI readability withheld `),
      );
    }
    expect(page).toContain('action="/api/sites"');
  });

  it('the client page opens from the matrix, on that client', async () => {
    actAsSouth();
    const page = await html(ClientPage({ ...bySite(harbor.id), ...search() }));
    expect(page).toMatch(new RegExp(`<h1[^>]*>[^<]*${harbor.host.replaceAll('.', '\\.')}`));
    expect(page).not.toContain(south.client.host);
  });

  it('a scheduled client report goes from the form to the page its contact opens', async () => {
    h.events.length = 0;
    // The contact and the schedule, as the client reports page's two forms save them.
    actAsSouth();
    const contact = await EDIT_CLIENT(
      request('PATCH', { clientName: 'Harbor Light', contactEmail: CONTACT }),
      bySite(harbor.id),
    );
    expect(await contact.json()).toEqual({ contactChanged: true, confirmation: 'none' });
    const saved = await PUT_SCHEDULE(request('PUT', WEEKLY), bySite(harbor.id));
    expect(await saved.json()).toMatchObject({ confirmation: 'asked' });

    // The one confirmation mail the save asked for.
    const [ask] = sentEvents('report.confirmation.requested');
    const { handlers, transport } = mailer();
    expect(await handlers.reportConfirm(ask!.data.site_id!, ask!.data.request_id!)).toBe('sent');
    expect(transport.sent[0]!.to).toBe(CONTACT);

    // Due, and not confirmed: the hourly run sends no report, and does not ask a second time.
    const makeDue = () =>
      h.db.query(
        `update public.report_schedules set next_run_at = date_trunc('hour', now()) - interval '1 hour'
          where site_id = $1`,
        [harbor.id],
      );
    await makeDue();
    expect(await run()).toMatchObject({
      due: 1,
      queued: 0,
      confirmations: 0,
      skipped: { unconfirmed: 1 },
    });
    expect(h.events).toHaveLength(1);

    // The mail's link, then its button.
    as(null);
    const landed = await LAND_CONFIRM(
      request('GET'),
      byToken(tokenIn(transport.sent[0]!.text, '/s/confirm/', 43)),
    );
    const cookie = landed.headers.get('set-cookie')!.split(';')[0]!;
    const confirmed = await CONFIRM_RECIPIENT(request('POST', {}, { cookie }));
    expect(await confirmed.json()).toEqual({ confirmed: true });

    // Due again, now confirmed: one report, for this client alone, and a next run a week on.
    await makeDue();
    expect(await run()).toMatchObject({ due: 1, queued: 1, skipped: {} });
    const [send, ...others] = sentEvents('report.send.requested');
    expect(others).toEqual([]);
    const reportId = send!.data.report_id!;
    expect((await run()).due).toBe(0);
    const { next } = await one<{ next: Date }>(
      'select next_run_at next from public.report_schedules where site_id = $1',
      [harbor.id],
    );
    expect(next.getTime()).toBeGreaterThan(Date.now());

    // The mail goes to the contact once, and its link opens the report signed out.
    expect(await handlers.clientReport(reportId)).toBe('sent');
    expect(await handlers.clientReport(reportId)).not.toBe('sent');
    const reports = transport.sent.slice(1);
    expect(reports.map((m) => m.to)).toEqual([CONTACT]);
    const mail = reports[0]!.text;
    expect(mail).toContain(harbor.host);
    expect(mail).not.toContain(south.client.host);
    expect(leaked(mail, north)).toEqual([]);
    const token = tokenIn(mail, '/s/', 22);
    as(null);
    const opened = await OPEN_LINK(request('GET'), byToken(token));
    expect(opened.headers.get('location')).toContain(`/s/view/${reportId}`);
    h.cookies.set('cm_share', token);
    const shared = await html(SharedProofPage({ params: Promise.resolve({ reportId }) }));
    expect(shared).toContain(harbor.host);
    expect(shared).not.toContain(south.client.host);

    // The client reports page shows it: the contact confirmed, and the report among those sent.
    actAsSouth();
    const page = await html(ClientReportsPage(search()));
    expect(page).toContain(`href="/reports/${reportId}"`);
    expect(page).toContain(CONTACT);
    // North's page has none of it.
    as(north.owner, north.accountId);
    expect(await html(ClientReportsPage(search()))).not.toContain(CONTACT);
  });
});
