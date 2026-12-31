/**
 * One request reads its session and its viewer once (issue #676). The layouts and pages here are the
 * live ones, over PGlite with every migration applied: each request's client is the PostgREST
 * stand-in as its signed-in user, so row security answers, and React's own per-request `cache()`
 * runs (`helpers/request-scope.ts`). Every call a request makes is counted, with its round: a call's
 * round is one more than the latest round that had answered when it was sent.
 *
 * Not counted: the middleware's own session refresh, which is another client, and the
 * `is_internal_subject` lookup, which is kept for 60 seconds across requests.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { buildCheck } from '@crawlmouse/engine/v2/pipeline';
import type { BatchResult, CrawlPage } from '@crawlmouse/types/v2';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ReactElement, ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordedBuild } from '../../../../packages/engine/fixtures/v2/build/recorded';
import { inRequest } from '../helpers/request-scope';

interface Sent {
  name: string;
  round: number;
}
/** One request: who asks, what their switcher names, and what the request sent. */
interface Req {
  user: { id: string; email: string } | null;
  chosen: string | null;
  sent: Sent[];
  answered: number;
}

let db: PGlite;
const requests = new AsyncLocalStorage<Req>();
function current(): Req {
  const r = requests.getStore();
  if (!r) throw new Error('read outside a request');
  return r;
}

async function track<T>(name: string, send: () => PromiseLike<T>): Promise<T> {
  const r = current();
  const round = r.answered + 1;
  r.sent.push({ name, round });
  try {
    return await send();
  } finally {
    r.answered = Math.max(r.answered, round);
  }
}

/** The stored proof page, and what the report page recorded of its reader. */
const PROOF = {
  title: 'Before and after',
  lines: ['client.example'],
  sections: [],
  notMeasured: [],
  footer: { text: 'Checked with Crawlmouse', href: 'https://crawlmouse.com/' },
};
const captured = vi.fn(async (..._a: unknown[]) => undefined);

/** A read of `site_fixes` that asks for the packets' bodies. */
const PACKET_READ = 'site_fixes with packets';

/**
 * What a read is counted as: a count-only select is a HEAD request, a read of the fixes' packets is
 * told apart from the other reads of the fixes, and the viewer's list of the caller's own seats
 * (`readViewer`) from the other reads of `seats` a page makes.
 */
function selected(table: string, [columns, options]: unknown[]): string {
  if ((options as { head?: boolean } | undefined)?.head) return `HEAD ${table}`;
  if (table.endsWith('site_fixes') && /\*|\bpacket\b/.test(String(columns))) return PACKET_READ;
  return table === 'seats' && columns === 'id, account_id, role, theme' ? 'viewer seats' : table;
}

/** A query whose sending is counted under `name`. */
function metered<T extends object>(query: T, name: string): T {
  return new Proxy(query, {
    get(target, prop) {
      const value = Reflect.get(target, prop) as unknown;
      if (typeof value !== 'function') return value;
      if (prop === 'then') {
        return (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) =>
          track(
            name,
            () => new Promise((resolve, reject) => value.call(target, resolve, reject)),
          ).then(ok, no);
      }
      return (...args: unknown[]) => {
        return metered(
          value.apply(target, args) as object,
          prop === 'select' ? selected(name, args) : name,
        );
      };
    },
  });
}

const meteredClient = (client: SupabaseClient, who: string): SupabaseClient =>
  ({
    from: (table: string) => metered(client.from(table), `${who}${table}`),
    rpc: (fn: string, args?: Record<string, unknown>) =>
      metered(client.rpc(fn, args) as object, `${who}rpc ${fn}`),
  }) as unknown as SupabaseClient;

vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  cache: (await import('../helpers/request-scope')).cache,
}));
vi.mock('next/headers', async () => {
  const { REWRITE_HEADER } = await import('@/lib/v2/rewrites');
  return {
    cookies: async () => {
      const { chosen } = current();
      return {
        getAll: () => [],
        get: (name: string) =>
          name === 'cm_account' && chosen !== null ? { name, value: chosen } : undefined,
      };
    },
    headers: async () => new Headers({ [REWRITE_HEADER]: '1' }),
  };
});
vi.mock('@supabase/ssr', async () => {
  const { postgrestOver } = await import('../helpers/postgrest-pglite');
  return {
    // As a real client does, it keeps the session it was made with.
    createServerClient: () => {
      const { user } = current();
      const as = user ? { as: { userId: user.id } } : {};
      return {
        ...meteredClient(postgrestOver(db, as), ''),
        auth: {
          getUser: () => track('getUser', async () => ({ data: { user }, error: null })),
        },
      };
    },
  };
});
vi.mock('@/lib/supabase/admin', async () => {
  const { postgrestOver } = await import('../helpers/postgrest-pglite');
  // Every stored object here is the one proof page.
  const storage = {
    from: () => ({
      download: () =>
        track('download', async () => ({ data: new Blob([JSON.stringify(PROOF)]), error: null })),
    }),
  };
  return { supabaseAdmin: () => ({ ...meteredClient(postgrestOver(db), 'admin '), storage }) };
});
vi.mock('@/lib/v2/agency/events', async (original) => ({
  ...(await original<typeof import('@/lib/v2/agency/events')>()),
  agencyCaptureFor: () => captured,
}));
vi.mock('@/lib/v2/ops/internal-marker', async (original) => ({
  ...(await original<typeof import('@/lib/v2/ops/internal-marker')>()),
  defaultInternalLookup: async () => false,
}));

import { IdentifyPerson } from '@/components/analytics/IdentifyPerson';
import { IdentifyPersonMount } from '@/components/analytics/IdentifyPersonMount';
import { AccountStateScreen } from '@/components/v2/screens/account/AccountStateScreen';
import {
  addSeat,
  keptSite,
  makePaid,
  person,
  removeSeat,
  scopeWorld,
  sessionOver,
  type Person,
  type ScopeWorld,
} from '@/lib/v2/account/sites-test-support';
import { sessionCrawlReader } from '@/lib/v2/account/crawl-crumb';
import { sessionSeat } from '@/lib/v2/account/session-theme';
import { siteOfCaller } from '@/lib/v2/account/pages';
import { openClient } from '@/lib/v2/agency/client-page';
import { BOARD_INCIDENT_ID } from '@/lib/fixtures/v2/monitoring-board';
import { openReport } from '@/lib/v2/reports/report-page';
import { readSettingsPage } from '@/lib/v2/account/settings-pages';
import { loadViewer } from '@/lib/v2/account/viewer';
import { pageVantage, persistBuiltCheck } from '@/lib/v2/pipeline/persist';
import { pglitePersistDb, seedRunningCheck } from '@/lib/v2/pipeline/test-support/pglite';
import AccountLayout from '@/app/(account)/layout';
import SettingsPage from '@/app/(account)/settings/page';
import AgencyLayout from '@/app/agency/layout';
import ClientLayout from '@/app/agency/clients/[siteId]/layout';
import ClientPage from '@/app/agency/clients/[siteId]/page';
import ClientBeforeAfterPage from '@/app/agency/clients/[siteId]/before-after/page';
import AlertsLayout from '@/app/alerts/layout';
import AlertsPage from '@/app/alerts/(list)/page';
import IncidentLayout from '@/app/alerts/[id]/layout';
import IncidentPage from '@/app/alerts/[id]/page';
import DashboardLayout from '@/app/dashboard/v2/layout';
import DashboardPage from '@/app/dashboard/v2/page';
import ReportsLayout from '@/app/reports/layout';
import ReportLayout from '@/app/reports/[id]/layout';
import ReportPage from '@/app/reports/[id]/page';
import SitesLayout from '@/app/sites/layout';
import SiteLayout from '@/app/sites/[id]/layout';
import SitePage from '@/app/sites/[id]/page';
import SeatsPage from '@/app/seats/page';
import { applyAllMigrations, freshDb } from '../helpers/pglite-migrations';
import { insertRow, ROWS } from '../helpers/v2-check-tables';

let ann: Person;
let ben: Person;
let annSite: string;
let benSite: string;
/** The one Agency account of this database: its rows' ids are fixed, so it is made once. */
let world: Promise<ScopeWorld> | undefined;
const theWorld = () => (world ??= scopeWorld(db));

beforeAll(async () => {
  db = await freshDb();
  await applyAllMigrations(db);
  ann = await person(db, 'ann');
  ben = await person(db, 'ben');
  annSite = (await keptSite(db, ann.accountId)).id;
  benSite = (await keptSite(db, ben.accountId)).id;
}, 300_000);
afterAll(async () => {
  await db?.close();
});
beforeEach(() => {
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'phc_test');
});
afterEach(() => vi.unstubAllEnvs());

/** Runs `render` as one request of `who`'s, and returns its answer with what it sent. */
async function request<T>(
  who: Person | null,
  render: () => Promise<T>,
  chosen: string | null = null,
): Promise<{ out: T; sent: Sent[] }> {
  const r: Req = {
    user: who && { id: who.id, email: who.email },
    chosen,
    sent: [],
    answered: 0,
  };
  const out = await requests.run(r, () => inRequest(render));
  return { out, sent: r.sent };
}

const count = (sent: Sent[], name: string) => sent.filter((s) => s.name === name).length;
const summary = (sent: Sent[]) => ({
  calls: sent.length,
  rounds: Math.max(0, ...sent.map((s) => s.round)),
  getUser: count(sent, 'getUser'),
  viewerSeats: count(sent, 'viewer seats'),
});

/** Renders the IdentifyPersonMount a layout returns, which the layout must hold. */
async function mountIn(layout: ReactNode): Promise<ReactElement | null> {
  const { children } = (layout as ReactElement<{ children: ReactElement[] }>).props;
  const mount = [children].flat().find((c) => c?.type === IdentifyPersonMount);
  if (!mount) throw new Error('the layout mounts no IdentifyPersonMount');
  return (mount.type as typeof IdentifyPersonMount)() as Promise<ReactElement | null>;
}
const none = Promise.resolve({});

const dashboard = () =>
  Promise.all([
    DashboardPage({ searchParams: none }),
    mountIn(DashboardLayout({ children: null })),
  ]);
const alerts = () =>
  Promise.all([AlertsPage({ searchParams: none }), mountIn(AlertsLayout({ children: null }))]);
/** The site page: its own layout refuses before the page runs, beside the outer layout's mount. */
const site =
  (id: string, search: Record<string, string> = {}) =>
  () =>
    Promise.all([
      Promise.resolve(SiteLayout({ children: null, params: Promise.resolve({ id }) })).then(() =>
        SitePage({ params: Promise.resolve({ id }), searchParams: Promise.resolve(search) }),
      ),
      mountIn(SitesLayout({ children: null })),
    ]);
const settings = () =>
  Promise.all([
    (SettingsPage as (p: object) => Promise<ReactNode>)({ searchParams: none }),
    Promise.resolve(AccountLayout({ children: null })).then(mountIn),
  ]);
/** A client's page, as the site page: its own layout first, beside the outer layout's mount. */
const client = (Page: typeof ClientPage) => (siteId: string) => () =>
  Promise.all([
    Promise.resolve(ClientLayout({ children: null, params: Promise.resolve({ siteId }) })).then(
      () => Page({ params: Promise.resolve({ siteId }), searchParams: none }),
    ),
    mountIn(AgencyLayout({ children: null })),
  ]);
const report = (id: string) => () =>
  Promise.all([
    Promise.resolve(ReportLayout({ children: null, params: Promise.resolve({ id }) })).then(() =>
      ReportPage({ params: Promise.resolve({ id }) }),
    ),
    mountIn(ReportsLayout({ children: null })),
  ]);
const incident = (id: string) => () =>
  Promise.all([
    Promise.resolve(IncidentLayout({ children: null, params: Promise.resolve({ id }) })).then(() =>
      IncidentPage({ params: Promise.resolve({ id }), searchParams: none }),
    ),
    mountIn(AlertsLayout({ children: null })),
  ]);
const seats = () => SeatsPage({ searchParams: none });
/** What a router prefetch of /alerts renders: the layout, with its loading skeleton for the page. */
const alertsShell = () => mountIn(AlertsLayout({ children: null }));

const PAGES: [string, () => Promise<unknown>][] = [
  ['/dashboard/v2', dashboard],
  ['/alerts', alerts],
  ['/sites/[id]', () => site(annSite)()],
  ['/settings', settings],
  ['/agency/clients/[siteId]', () => client(ClientPage)(annSite)()],
  ['/agency/clients/[siteId]/before-after', () => client(ClientBeforeAfterPage)(annSite)()],
];

describe('one request, one session read and one viewer read', () => {
  it.each(PAGES)('%s', async (_path, render) => {
    const { sent } = await request(ann, render);
    expect(summary(sent)).toMatchObject({ getUser: 1, viewerSeats: 1 });
    // The mount in the layout read the person's traits in the same request.
    expect(count(sent, 'HEAD checks')).toBe(1);
  });

  // Every call of the request, the account's records included, for a Free account with one site and
  // no check. A page that reads something new changes its number here.
  it.each([
    ['/dashboard/v2', dashboard, 26],
    ['/sites/[id]', () => site(annSite)(), 31],
  ] as [string, () => Promise<unknown>, number][])(
    '%s makes a known number of calls',
    async (_path, render, calls) => {
      // The account's default alert rules are written on a first visit.
      await request(ann, render);
      expect(summary((await request(ann, render)).sent).calls).toBe(calls);
    },
  );

  // The running audit's page (/audit/[id]/overview) reads its crumb and its times' zone from the
  // viewer: the zone sends no call of its own (#653).
  it('the running audit’s reader sends what reading the viewer sends, and no more', async () => {
    await db.query('update accounts set timezone = $1 where id = $2', [
      'America/Indiana/Indianapolis',
      ann.accountId,
    ]);
    const { out, sent } = await request(ann, sessionCrawlReader);
    expect(out.zone).toBe('America/Indiana/Indianapolis');
    expect(sent).toEqual((await request(ann, loadViewer)).sent);
    const both = await request(ann, () => Promise.all([sessionCrawlReader(), loadViewer()]));
    expect(both.sent).toHaveLength(sent.length);
    const signedOut = await request(null, sessionCrawlReader);
    expect(signedOut.out.zone).toBeNull();
    expect(signedOut.sent.map((s) => s.name)).toEqual(['getUser']);
  });

  // A graded audit's segment, map and fix pages take their times' zone from the read of the seats
  // that their theme comes from: the session and that one call, as before the zone (#653).
  it('the graded audit’s pages read the zone in the seat’s own call, and it is the viewer’s', async () => {
    const zoneOf = (id: string, zone: string) =>
      db.query('update accounts set timezone = $1 where id = $2', [zone, id]);
    await zoneOf(ann.accountId, 'America/Indiana/Indianapolis');
    const { out, sent } = await request(ann, sessionSeat);
    expect(out).toEqual({ theme: 'system', zone: 'America/Indiana/Indianapolis' });
    expect(sent).toEqual([
      { name: 'getUser', round: 1 },
      { name: 'seats', round: 2 },
    ]);
    const signedOut = await request(null, sessionSeat);
    expect(signedOut.out).toEqual({ theme: null, zone: null });
    expect(signedOut.sent.map((s) => s.name)).toEqual(['getUser']);

    // On two accounts, each choice reads the zone the running audit reads.
    const fay = await person(db, 'fay');
    await addSeat(db, ann.accountId, fay, 'developer');
    await zoneOf(fay.accountId, 'Europe/Berlin');
    for (const [chosen, zone] of [
      [null, 'Europe/Berlin'],
      [ann.accountId, 'America/Indiana/Indianapolis'],
      [ben.accountId, 'Europe/Berlin'],
    ] as const) {
      expect((await request(fay, sessionSeat, chosen)).out.zone, String(chosen)).toBe(zone);
      expect((await request(fay, sessionCrawlReader, chosen)).out.zone, String(chosen)).toBe(zone);
    }
  });

  // The account frame's cost, on a page with almost no data of its own: an owner's one site, no check.
  it('/settings makes a known number of calls, in a known number of rounds', async () => {
    await request(ann, settings);
    const { sent } = await request(ann, settings);
    expect(summary(sent)).toMatchObject({ calls: 21, rounds: 7 });
    // Who may read is asked once, and answers before the service role reads.
    expect(count(sent, 'rpc member_role')).toBe(1);
    const role = sent.find((s) => s.name === 'rpc member_role')!;
    const service = sent.filter((s) => s.name.startsWith('admin '));
    expect(service.length).toBeGreaterThan(0);
    for (const s of service) expect(s.round, s.name).toBeGreaterThan(role.round);
    // The account's rules are read once their defaults are stored.
    const seeded = sent.find((s) => s.name === 'admin rpc seed_default_alert_rules')!;
    const rules = sent.filter((s) => s.name === 'alert_rules');
    expect(rules).toHaveLength(2);
    for (const s of rules) expect(s.round).toBeGreaterThan(seeded.round);
  });

  it('two components that ask for the viewer in one request cause one read', async () => {
    const one = await request(ann, loadViewer);
    const two = await request(ann, () => Promise.all([loadViewer(), loadViewer()]));
    expect(two.sent).toEqual(one.sent);
    expect(two.sent.map((s) => s.name)).toEqual(['getUser', 'viewer seats', 'accounts']);
    expect(two.out[0]).toBe(two.out[1]);
  });

  it('the shell of /alerts reads one account once, for the entitlement and the switcher list', async () => {
    const { sent } = await request(ann, alertsShell);
    expect(sent).toEqual([
      { name: 'getUser', round: 1 },
      { name: 'viewer seats', round: 2 },
      { name: 'accounts', round: 3 },
      { name: 'sites', round: 4 },
      { name: 'HEAD checks', round: 5 },
    ]);
  });
});

/**
 * The site page of a checked site, by how it is reached (issue #683). A full page load and a client
 * navigation from another section each render the two layouts and the page; a navigation between the
 * pages of one site's fixes renders the page alone. The root layout, which only a full load renders,
 * reads nothing. Router prefetches are not counted.
 */
describe('/sites/[id] of a checked site reads no packet', () => {
  /** The live fixes the site is brought to for its second page: 50 and 10. */
  const TOTAL = 60;
  let gus: Person;
  let checked: string;

  beforeAll(async () => {
    gus = await person(db, 'gus');
    const input = recordedBuild();
    checked = input.site.id;
    await seedRunningCheck(db, { ...input.site, account_id: gus.accountId }, input.check);
    await persistBuiltCheck(pglitePersistDb(db), {
      built: buildCheck(input),
      vantage: pageVantage(
        (input.batches as BatchResult[]).flatMap((b): CrawlPage[] =>
          b.kind === 'crawl' ? b.pages : [],
        ),
      ),
      map_path: null,
      read: [],
    });
  }, 300_000);

  /**
   * V2_ACCOUNT_FRAME_FN on: the caller's own reads are one call, and the service role reads after it.
   * `sites` and `HEAD checks` are the layout's mount, reading the person's traits. The site's fix
   * events are counted a round after `HEAD checks` but do not wait for it: they wait for the fixes.
   */
  const framed = async () => {
    const off = (await request(gus, settings)).sent;
    vi.stubEnv('V2_ACCOUNT_FRAME_FN', '1');
    const on = (await request(gus, settings)).sent;
    const names = (sent: Sent[], round: number) =>
      sent.filter((s) => s.round === round).map((s) => s.name);
    const pro = off.some((s) => s.name === 'subscriptions');
    expect(summary(off)).toMatchObject({ calls: pro ? 23 : 22, rounds: 8 });
    expect(summary(on)).toMatchObject({ calls: 15, rounds: 5, getUser: 1, viewerSeats: 0 });
    expect([1, 2].map((round) => names(on, round))).toEqual([['getUser'], ['rpc account_frame']]);
    expect(names(on, 3).sort()).toEqual([
      'admin accounts',
      'admin changes',
      'admin checks',
      'admin report_schedules',
      'admin rpc seed_default_alert_rules',
      'admin site_fixes',
      'admin sites',
      'admin users',
      'alert_rules',
      'reports',
      'sites',
    ]);
    // The service role is asked for nothing it was not asked for before.
    const service = (sent: Sent[]) => sent.map((s) => s.name).filter((n) => n.startsWith('admin '));
    expect(service(on).sort()).toEqual(service(off).sort());
  };

  const counted = async (search: Record<string, string> = {}) => {
    const within = () =>
      SitePage({
        params: Promise.resolve({ id: checked }),
        searchParams: Promise.resolve(search),
      });
    const of = async (render: () => Promise<unknown>) => {
      const { sent } = await request(gus, render);
      return { calls: sent.length, packets: count(sent, PACKET_READ) };
    };
    // The account's default alert rules are written on a first visit.
    await of(within);
    return { load: await of(site(checked, search)), within: await of(within) };
  };

  it('on Free', async () => {
    expect(await counted()).toEqual({
      load: { calls: 33, packets: 0 },
      within: { calls: 31, packets: 0 },
    });
  });

  it('on Free, /settings with and without the frame’s one call', framed);

  it('on Pro, for a site whose fixes fit one page', async () => {
    await makePaid(db, gus.accountId, 'pro');
    expect(await counted()).toEqual({
      load: { calls: 38, packets: 0 },
      within: { calls: 36, packets: 0 },
    });
  });

  it('on Pro, /settings with and without the frame’s one call', framed);

  it('on Pro, on the second page of a site’s fixes', async () => {
    await db.query(
      `with own as (select count(*)::int as n from public.site_fixes
                     where site_id = $1 and rank is not null),
            model as (select * from public.site_fixes
                       where site_id = $1 and packet is not null and status = 'open'
                       order by rank limit 1)
       insert into public.site_fixes
       select (jsonb_populate_record(null::public.site_fixes, to_jsonb(model) || jsonb_build_object(
                'id', gen_random_uuid(), 'fingerprint', substr(md5('grown ' || i), 1, 16),
                'number', 20000 + i, 'rank', i))).*
         from model, own, generate_series(own.n + 1, $2::int) as i`,
      [checked, TOTAL],
    );
    expect(await counted({ fixes: 'all', page: '2' })).toEqual({
      load: { calls: 39, packets: 0 },
      within: { calls: 37, packets: 0 },
    });
  });
});

/**
 * The three detail pages under the layouts that refuse them (issue #741): each layout and its page
 * share the request's session, viewer and item, and what one session read is no other's answer.
 */
describe('a detail page, its layout and the mount share one request’s reads', () => {
  let w: ScopeWorld;
  const proof = randomUUID();

  beforeAll(async () => {
    w = await theWorld();
    await insertRow(db, 'reports', {
      ...ROWS.reports(proof, w.accountId, w.site1.id, w.site1.check),
      kind: 'compare',
      format: 'html',
      storage_path: `${w.accountId}/${proof}`,
      file_state: 'stored',
    });
  }, 300_000);
  beforeEach(() => {
    vi.stubEnv('V2_MONITORING_UI', '1');
    captured.mockClear();
  });

  /** Each page as it is served, then without the layout that refuses it. */
  const details = (): [string, () => Promise<unknown>, () => Promise<unknown>][] => {
    const siteId = w.site1.id;
    const beside = (page: () => Promise<unknown>, outer: () => ReactNode) => () =>
      Promise.all([page(), mountIn(outer())]);
    const agency = (Page: typeof ClientPage) =>
      beside(
        () => Page({ params: Promise.resolve({ siteId }), searchParams: none }),
        () => AgencyLayout({ children: null }),
      );
    const id = BOARD_INCIDENT_ID;
    return [
      ['/agency/clients/[siteId]', client(ClientPage)(siteId), agency(ClientPage)],
      [
        '/agency/clients/[siteId]/before-after',
        client(ClientBeforeAfterPage)(siteId),
        agency(ClientBeforeAfterPage),
      ],
      [
        '/reports/[id]',
        report(proof),
        beside(
          () => ReportPage({ params: Promise.resolve({ id: proof }) }),
          () => ReportsLayout({ children: null }),
        ),
      ],
      [
        '/alerts/[id]',
        incident(id),
        beside(
          () => IncidentPage({ params: Promise.resolve({ id }), searchParams: none }),
          () => AlertsLayout({ children: null }),
        ),
      ],
    ];
  };

  it('each asks the Auth server once and reads the viewer once', async () => {
    for (const [path, render] of details()) {
      const { sent } = await request(w.owner, render);
      // The report page's theme reads the seats through the request's one read too.
      expect(summary(sent), path).toMatchObject({ getUser: 1, viewerSeats: 1 });
    }
  });

  // Every call of the request, for an Agency account with two checked sites; the incident is the
  // sample, with the incident switches off. A page that reads something new changes its number here.
  it('the layout adds no call to the page it refuses', async () => {
    const counts: Record<string, number> = {};
    // The account's default alert rules are written on a first visit.
    await request(w.owner, client(ClientPage)(w.site1.id));
    for (const [path, render, without] of details()) {
      counts[path] = (await request(w.owner, render)).sent.length;
      expect((await request(w.owner, without)).sent.length, path).toBe(counts[path]);
    }
    expect(counts).toEqual({
      // Three more than its before-and-after page: today's monitoring status (issue #696).
      '/agency/clients/[siteId]': 33,
      '/agency/clients/[siteId]/before-after': 30,
      '/reports/[id]': 9,
      '/alerts/[id]': 27,
    });
  });

  // Issue #786: who a page is on for at `preview` is answered by the request's one session read.
  it('at preview, a listed user’s monitoring pages send what they send at 1', async () => {
    const pages = [alerts, incident(BOARD_INCIDENT_ID)] as (() => Promise<unknown>)[];
    const counted = async () => {
      const counts: number[] = [];
      for (const page of pages) counts.push((await request(w.owner, page)).sent.length);
      return counts;
    };
    const on = await counted();
    vi.stubEnv('V2_MONITORING_UI', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', w.owner.id);
    expect(await counted()).toEqual(on);
    // The sample's pages, with the incident switches off.
    expect(on).toEqual([27, 27]);
    // For a user who is not listed /alerts is the page it was, which asks what that page asks.
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', w.stranger.id);
    const unlisted = (await request(w.owner, alerts)).sent.length;
    vi.stubEnv('V2_MONITORING_UI', '');
    expect([unlisted, (await request(w.owner, alerts)).sent.length]).toEqual([29, 29]);
  });

  it('at preview, an incident page refused to an unlisted or signed-out caller reads no table', async () => {
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', w.owner.id);
    const params = () => Promise.resolve({ id: BOARD_INCIDENT_ID });
    for (const [ui, who, asked] of [
      ['preview', w.stranger, ['getUser']],
      ['preview', null, ['getUser']],
      ['', w.owner, []],
    ] as const) {
      vi.stubEnv('V2_MONITORING_UI', ui);
      const { out, sent } = await request(who, () =>
        Promise.allSettled([
          IncidentLayout({ children: null, params: params() }),
          IncidentPage({ params: params(), searchParams: none }),
        ]),
      );
      for (const part of out)
        expect(part).toMatchObject({ reason: { digest: expect.stringMatching(/404/) } });
      expect(
        sent.map((s) => s.name),
        `${ui} ${who?.id}`,
      ).toEqual(asked);
    }
  });

  it('a report is recorded as viewed once a request, for its reader', async () => {
    await request(w.owner, report(proof));
    expect(captured.mock.calls).toEqual([
      ['proof_viewed', { accountId: w.accountId, userId: w.owner.id }, { via: 'account' }],
    ]);
  });

  it('two people at once: the one the item is not for is not given the other’s read', async () => {
    const both = <T>(open: () => Promise<T>) =>
      Promise.all([request(w.owner, open), request(w.stranger, open)]);
    const [ours, theirs] = await both(() => openClient(w.site1.id));
    expect(ours.out.site).toMatchObject({ accountId: w.accountId, seatId: w.owner.seatId });
    expect(theirs.out).toMatchObject({ user: { id: w.stranger.id }, site: null });
    const [read, refused] = await both(() => openReport(proof));
    expect(read.out.proof).toMatchObject({ accountId: w.accountId });
    expect(refused.out).toMatchObject({ user: { id: w.stranger.id }, proof: null });
  });

  it('within one render, the site read is kept for its own client, caller and site alone', async () => {
    await inRequest(async () => {
      const [owner, stranger] = [sessionOver(db, w.owner), sessionOver(db, w.stranger)];
      const first = siteOfCaller(owner, w.owner.id, w.site1.id);
      expect(siteOfCaller(owner, w.owner.id, w.site1.id)).toBe(first);
      expect(await first).toEqual({
        accountId: w.accountId,
        seatId: w.owner.seatId,
        tier: 'agency',
        staging: false,
      });
      // Another client is refused, whichever caller it names; so is another caller on this client.
      expect(await siteOfCaller(stranger, w.stranger.id, w.site1.id)).toBeNull();
      expect(await siteOfCaller(stranger, w.owner.id, w.site1.id)).toBeNull();
      expect(await siteOfCaller(owner, w.stranger.id, w.site1.id)).toBeNull();
      expect(siteOfCaller(owner, w.owner.id, w.site2.id)).not.toBe(first);
    });
  });
});

describe('nothing is kept between requests', () => {
  const identified = (el: unknown) =>
    (el as ReactElement<{ traits: { userId: string; set: { account_id: string } } }>).props.traits;

  it('two requests in a row, for two people, each get their own user, viewer and account', async () => {
    for (const who of [ann, ben, ann]) {
      const { out, sent } = await request(who, () =>
        Promise.all([loadViewer(), mountIn(AlertsLayout({ children: null }))]),
      );
      const [viewer, mount] = out;
      if (viewer.kind !== 'viewer') throw new Error(`expected a viewer, got ${viewer.kind}`);
      expect(viewer.viewer).toMatchObject({
        userId: who.id,
        email: who.email,
        account: { id: who.accountId },
        seat: { id: who.seatId },
      });
      expect(viewer.viewer.accounts.map((a) => a.id)).toEqual([who.accountId]);
      expect(mount!.type).toBe(IdentifyPerson);
      expect(identified(mount)).toMatchObject({
        userId: who.id,
        set: { account_id: who.accountId },
      });
      expect(summary(sent)).toMatchObject({ getUser: 1, viewerSeats: 1 });
    }
  });

  it('two requests at once stay apart', async () => {
    const [a, b] = await Promise.all([request(ann, loadViewer), request(ben, loadViewer)]);
    expect(a.out).toMatchObject({ kind: 'viewer', viewer: { userId: ann.id } });
    expect(b.out).toMatchObject({ kind: 'viewer', viewer: { userId: ben.id } });
  });

  it('a seat removed between two requests is gone from the second', async () => {
    const cat = await person(db, 'cat');
    expect((await request(cat, loadViewer)).out.kind).toBe('viewer');
    await removeSeat(db, cat.seatId);
    expect((await request(cat, loadViewer)).out).toEqual({ kind: 'no_account', userId: cat.id });
  });
});

describe('who is refused, and which account is read, are as they were', () => {
  const toLogin = (path: string) => ({
    digest: expect.stringContaining(`;/login?next=${encodeURIComponent(path)};`),
  });
  const notFoundError = { digest: expect.stringMatching(/404/) };

  it('a signed-out request is sent to sign in, and reads no row', async () => {
    for (const [path, render] of [
      ['/dashboard', () => DashboardPage({ searchParams: none })],
      ['/alerts', () => AlertsPage({ searchParams: none })],
      [
        `/sites/${annSite}`,
        () => SitePage({ params: Promise.resolve({ id: annSite }), searchParams: none }),
      ],
      [
        `/sites/${annSite}`,
        () => SiteLayout({ children: null, params: Promise.resolve({ id: annSite }) }),
      ],
    ] as [string, () => Promise<unknown>][]) {
      const sent: Sent[] = [];
      const attempt = request(null, async () => {
        try {
          return await render();
        } finally {
          sent.push(...current().sent);
        }
      });
      await expect(attempt, path).rejects.toMatchObject(toLogin(path));
      expect(sent.map((s) => s.name)).toEqual(['getUser']);
    }
  });

  it('a person with no active seat gets the account-state screen', async () => {
    const dan = await person(db, 'dan');
    await removeSeat(db, dan.seatId);
    for (const render of [dashboard, alerts]) {
      const { out } = await request(dan, render as () => Promise<unknown[]>);
      const [page, mount] = out as [ReactElement<{ state: string }>, unknown];
      expect(page.type).toBe(AccountStateScreen);
      expect(page.props.state).toBe('no_account');
      expect(mount).toBeNull();
    }
  });

  it('Settings refuses a person with no active seat, having read their seats alone', async () => {
    const hal = await person(db, 'hal');
    await removeSeat(db, hal.seatId);
    const sent: Sent[] = [];
    const attempt = request(hal, async () => {
      try {
        return await (SettingsPage as (p: object) => Promise<ReactNode>)({ searchParams: none });
      } finally {
        sent.push(...current().sent);
      }
    });
    await expect(attempt).rejects.toMatchObject(notFoundError);
    expect(sent.map((s) => s.name)).toEqual(['getUser', 'viewer seats']);
  });

  it('the site layout and the site page each refuse a site the caller does not sit on, with a 404', async () => {
    const params = () => Promise.resolve({ id: benSite });
    await expect(
      request(ann, () => SiteLayout({ children: null, params: params() }) as Promise<unknown>),
    ).rejects.toMatchObject(notFoundError);
    await expect(
      request(ann, () => SitePage({ params: params(), searchParams: none })),
    ).rejects.toMatchObject(notFoundError);
    // Its own person opens it, so the refusal is the caller's and not the site's.
    await expect(request(ben, site(benSite))).resolves.toBeDefined();
  });

  it('the switcher chooses among the caller’s own active seats and nothing else', async () => {
    const eve = await person(db, 'eve');
    const seat = await addSeat(db, ann.accountId, eve, 'developer');
    const accountOf = async (chosen: string | null) => {
      const { out } = await request(eve, loadViewer, chosen);
      return out.kind === 'viewer' ? out.viewer.account.id : out.kind;
    };
    expect(await accountOf(null)).toBe(eve.accountId);
    expect(await accountOf(ann.accountId)).toBe(ann.accountId);
    expect(await accountOf(ben.accountId)).toBe(eve.accountId);
    await removeSeat(db, seat);
    expect(await accountOf(ann.accountId)).toBe(eve.accountId);
  });
});

/** `value` as data: elements as their type, key and props, functions by name, instants to the ms. */
function asData(value: unknown): unknown {
  if (typeof value === 'function') return `function ${value.name}`;
  // The stand-in's own timestamps are Dates, which keep milliseconds; a JSON answer keeps them all.
  if (typeof value === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:\d\d)$/.test(value))
    return new Date(value).toISOString();
  if (value === null || typeof value !== 'object' || value instanceof Date) return value;
  if (value instanceof Map || value instanceof Set) return [...value].map(asData);
  if (Array.isArray(value)) return value.map(asData);
  const { type, key, props } = value as Partial<ReactElement>;
  const entries = '$$typeof' in value ? { type, key, props } : value;
  return Object.fromEntries(
    Object.entries(entries)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, asData(v)]),
  );
}

describe('V2_ACCOUNT_FRAME_FN: the same pages from one call', () => {
  let w: ScopeWorld;
  beforeAll(async () => {
    w = await theWorld();
  }, 300_000);
  // One clock for the requests compared; the database keeps its own.
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60_000 }));
  afterEach(() => vi.useRealTimers());

  const read = async (who: Person, page: () => Promise<unknown>, on: boolean, chosen?: string) => {
    vi.stubEnv('V2_ACCOUNT_FRAME_FN', on ? '1' : '');
    const { out, sent } = await request(who, page, chosen);
    return { data: asData(out), sent };
  };
  const PAGES: [string, () => Promise<unknown>][] = [
    ['/settings', settings],
    ['/seats', seats],
    ['/dashboard/v2', dashboard],
  ];

  it.each(PAGES)('%s has the same data for every role', async (path, page) => {
    const readers: [string, Person, string | undefined][] = [
      ['the owner', w.owner, undefined],
      ['an account manager', w.manager, w.accountId],
      ['a developer of one site', w.developer, w.accountId],
      ['a person with two seats and no choice', w.manager, undefined],
      ['a Free owner', ann, undefined],
    ];
    for (const [who, reader, chosen] of readers) {
      // The account's default alert rules are written on a first visit.
      await read(reader, settings, false, chosen);
      const off = await read(reader, page, false, chosen);
      const on = await read(reader, page, true, chosen);
      expect(on.data, `${path} for ${who}`).toEqual(off.data);
      const account = chosen ?? reader.accountId;
      // Not the same because both are empty: the page names the account, or the reader's address.
      const text = JSON.stringify(on.data);
      expect(text.includes(account) || text.includes(reader.email), `${path} for ${who}`).toBe(
        true,
      );
      expect(count(on.sent, 'viewer seats') + count(on.sent, 'rpc member_role')).toBe(0);
      expect(count(off.sent, 'rpc account_frame')).toBe(0);
      expect(on.sent.length).toBeLessThan(off.sent.length);
      // No choice among several seats: the frame of the seat picked is a second call.
      const second = who === 'a person with two seats and no choice';
      expect(count(on.sent, 'rpc account_frame'), who).toBe(second ? 2 : 1);
    }
  });

  it('a first visit shows the default alert rules it has just stored', async () => {
    const ivy = await person(db, 'ivy');
    const rules = async () =>
      (await db.query(`select 1 from alert_rules where account_id = $1`, [ivy.accountId])).rows;
    expect(await rules()).toHaveLength(0);
    const first = await read(ivy, settings, true);
    expect(await rules()).toHaveLength(6);
    expect(count(first.sent, 'alert_rules')).toBe(1);
    const again = await read(ivy, settings, true);
    expect(count(again.sent, 'alert_rules')).toBe(0);
    expect(first.data).toEqual(again.data);
    expect(first.data).toEqual((await read(ivy, settings, false)).data);
  });

  it('a person with no active seat is refused after the one call, and so is a signed-out one', async () => {
    const jan = await person(db, 'jan');
    await removeSeat(db, jan.seatId);
    vi.stubEnv('V2_ACCOUNT_FRAME_FN', '1');
    const sentBy = async (who: Person | null) => {
      const sent: Sent[] = [];
      const attempt = request(who, async () => {
        try {
          return await readSettingsPage();
        } finally {
          sent.push(...current().sent);
        }
      });
      return { kind: (await attempt).out.kind, sent: sent.map((s) => s.name) };
    };
    expect(await sentBy(jan)).toEqual({ kind: 'none', sent: ['getUser', 'rpc account_frame'] });
    expect(await sentBy(null)).toEqual({ kind: 'signed_out', sent: ['getUser'] });
  });

  it('two requests at once, and one after a seat is removed, each get their own answer', async () => {
    vi.stubEnv('V2_ACCOUNT_FRAME_FN', '1');
    const [a, b] = await Promise.all([request(ann, loadViewer), request(ben, loadViewer)]);
    expect(a.out).toMatchObject({ viewer: { userId: ann.id, account: { id: ann.accountId } } });
    expect(b.out).toMatchObject({ viewer: { userId: ben.id, account: { id: ben.accountId } } });
    const kim = await person(db, 'kim');
    expect((await request(kim, loadViewer)).out.kind).toBe('viewer');
    await removeSeat(db, kim.seatId);
    expect((await request(kim, loadViewer)).out).toEqual({ kind: 'no_account', userId: kim.id });
  });

  it('the switcher naming an account the caller has no seat on is not followed', async () => {
    vi.stubEnv('V2_ACCOUNT_FRAME_FN', '1');
    const { out } = await request(w.stranger, readSettingsPage, w.accountId);
    expect(out).toMatchObject({ kind: 'account', viewer: { accountId: w.stranger.accountId } });
    expect(JSON.stringify(out)).not.toContain(w.accountId);
  });
});
