/**
 * Issue #647's switches on the live pages, on PGlite with every migration applied: with a switch off
 * each page is the screen it was, and with it on an agency sees the new one, without losing the
 * current screen's forms. The account is `scopeWorld`'s agency; the stranger's is Free.
 */
import type { PGlite } from '@electric-sql/pglite';
import type { ReactElement } from 'react';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyAllMigrations, freshDb } from '@/__tests__/helpers/pglite-migrations';
import { insertRow } from '@/__tests__/helpers/v2-check-tables';
import {
  adminOver,
  keptSite,
  person,
  scopeWorld,
  sessionOver,
  type Person,
  type ScopeWorld,
} from '@/lib/v2/account/sites-test-support';
import { agencyAccount } from '@/lib/v2/agency/test-support';
import { ROUTING_TABLES } from '@/lib/v2/agency/test-support/routing-schema';
import { pgliteCheckReader } from '@/lib/v2/pipeline/test-support/pglite';

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  chosen: null as string | null,
  /** Every request the caller's session sends, each as the calls that built it. */
  asked: [] as [method: string, ...args: unknown[]][][],
}));

class NotFound extends Error {}

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'cm_account' && h.chosen !== null ? { name, value: h.chosen } : undefined,
  }),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new NotFound();
  },
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  // The Today board's "Check now" reads the page again.
  useRouter: () => ({ refresh: () => {} }),
}));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => sessionOver(h.db, h.user, h.asked),
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => adminOver(h.db) }));
vi.mock('@/lib/v2/pipeline/load', () => ({ supabaseCheckReader: () => pgliteCheckReader(h.db) }));

import AgencyPage from './agency/(list)/page';
import IntegrationsPage from './(account)/settings/integrations/page';
import ReportPage from './reports/[id]/page';
import ReportsPage from './reports/(list)/page';
import { DECEMBER_PROOF_ID, LISTED_REPORTS } from '@/lib/fixtures/v2/proof';

let w: ScopeWorld;
beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
  await h.db.exec(ROUTING_TABLES);
  w = await scopeWorld(h.db);
}, 300_000);
afterAll(async () => h.db?.close());
beforeEach(() => {
  // One instant for every render, so two renders of one screen are the same markup.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date() });
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('NEXT_PUBLIC_BASE_URL', 'https://crawlmouse.com');
  vi.stubEnv('V2_AGENCY_TODAY', '');
  vi.stubEnv('V2_PROOF_REPORTS_V1', '');
  as(w.owner);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const as = (p: Pick<Person, 'id' | 'email'>, chosen: string | null = w.accountId) => {
  h.user = { id: p.id, email: p.email };
  h.chosen = chosen;
};

type Query = Record<string, string>;
type Page = (p: { searchParams: Promise<Query> }) => Promise<ReactElement>;
const html = async (page: Page, query: Query = {}) =>
  renderToStaticMarkup(await page({ searchParams: Promise.resolve(query) }));
const proof = async (id: string) =>
  renderToStaticMarkup(await ReportPage({ params: Promise.resolve({ id }) }));

/** The menu entries a page marks as itself. */
const marked = (page: string) =>
  [...page.matchAll(/<(?:a|div) [^>]*aria-current="page"[^>]*><span>([^<]+)</g)].map((m) => m[1]);

const TODAY = 'aria-label="Clients today"';
const ROUTES = 'Where each client’s alerts go';
const PROOFS = /The \w+ proof report for /;

describe('with both switches off, each page is the screen it was', () => {
  it.each(['', '0', 'true'])('set to %j', async (value) => {
    vi.stubEnv('V2_AGENCY_TODAY', value);
    vi.stubEnv('V2_PROOF_REPORTS_V1', value);
    const agency = await html(AgencyPage);
    expect(agency).toContain(w.site1.host);
    expect(agency).toContain('action="/api/sites"');
    expect(agency).not.toContain(TODAY);
    const integrations = await html(IntegrationsPage);
    expect(integrations).toContain('Where Crawlmouse sends alerts, besides your email.');
    expect(integrations).not.toContain(ROUTES);
    const reports = await html(ReportsPage);
    expect(reports).toContain('action="/api/reports"');
    expect(reports).not.toMatch(PROOFS);
    await expect(proof(DECEMBER_PROOF_ID)).rejects.toBeInstanceOf(NotFound);
    for (const page of [agency, integrations, reports])
      expect(page).not.toContain('example-dental');
  });
});

describe('V2_AGENCY_TODAY', () => {
  it('shows an agency the Today board, and keeps the client matrix at ?view=clients', async () => {
    const before = await html(AgencyPage);
    vi.stubEnv('V2_AGENCY_TODAY', '1');
    const board = await html(AgencyPage);
    expect(board).toContain(TODAY);
    expect(board).toContain('href="/agency?view=clients"');
    // Two differences with the switch on, both in the menu: Today, marked coming while off, links to
    // the board at /agency, and Clients to the matrix's own address. Clients is marked on both.
    // Every other part of the client matrix stays identical.
    const coming = before.match(
      /<div class="(\S+) \S+" data-v2-rail-coming=""><span>Today<\/span><span class="[^"]+" data-v2-coming="">coming<\/span><\/div>/,
    );
    expect(coming).not.toBeNull();
    const clients = [
      ...before.matchAll(/<a class="\S+ \S+" aria-current="page" href="\/agency"><span>Clients</g),
    ];
    expect(clients).toHaveLength(1);
    const expected = before
      .replace(
        coming![0],
        () => '<a class="' + coming![1] + '" href="/agency"><span>Today</span></a>',
      )
      .replace(clients[0]![0], (a) => a.replace('"/agency"', '"/agency?view=clients"'));
    expect(await html(AgencyPage, { view: 'clients' })).toBe(expected);
    // The board marks Today and no other entry.
    expect(marked(before)).toEqual(['Clients']);
    expect(marked(expected)).toEqual(['Clients']);
    expect(marked(board)).toEqual(['Today']);
    for (const page of [board, expected]) expect(page).not.toContain('/agency/today');
  });

  it('answers a refused add-client form on the matrix, where the form is', async () => {
    vi.stubEnv('V2_AGENCY_TODAY', '1');
    const page = await html(AgencyPage, { notice: 'site_exists' });
    expect(page).not.toContain(TODAY);
    expect(page).toContain('action="/api/sites"');
  });

  it('leaves an account below Agency its gate, and its reports page', async () => {
    as(w.stranger, null);
    const [gate, reports] = [await html(AgencyPage), await html(ReportsPage)];
    vi.stubEnv('V2_AGENCY_TODAY', '1');
    expect(await html(AgencyPage)).toBe(gate);
    expect(gate).toContain('data-v2-agency-state="gate"');
    expect(await html(ReportsPage)).toBe(reports);
  });

  it('shows an agency its own clients’ routes on Integrations, each opening its form', async () => {
    vi.stubEnv('V2_AGENCY_TODAY', '1');
    const page = await html(IntegrationsPage);
    expect(page).toContain(ROUTES);
    expect(page).toContain('Your default channel');
    expect(page).not.toContain('example-dental');
    for (const site of [w.site1, w.site2]) {
      expect(page).toContain(`href="/settings/integrations?client=${site.id}#client-route"`);
      expect(page).not.toContain(`/api/sites/${site.id}/alert-route`);
      const open = await html(IntegrationsPage, { client: site.id });
      expect(open).toContain(`action="/api/sites/${site.id}/alert-route"`);
      expect(open).toContain(`Alerts for ${site.host}`);
      expect(open.match(/data-v2-primary/g)).toHaveLength(1);
    }
    // The account's own Slack webhook keeps its form.
    expect(page).toContain('action="/api/alert-rules"');
  });

  it('opens no form for a site that is not the account’s', async () => {
    vi.stubEnv('V2_AGENCY_TODAY', '1');
    const other = await keptSite(h.db, w.stranger.accountId);
    const page = await html(IntegrationsPage, { client: other.id });
    expect(page).not.toContain('alert-route"');
    expect(page).not.toContain(other.host);
  });

  it('R9: a stored route shows its last four characters, never its secret’s id', async () => {
    vi.stubEnv('V2_AGENCY_TODAY', '1');
    const secret = '6f1c2a8e-0000-4000-8000-00000000abcd';
    await h.db.query(
      `insert into public.client_alert_routes
         (account_id, site_id, enabled, email_recipients, slack_vault_secret_id, slack_last4)
       values ($1, $2, true, '{ops@client.example}', $3, 'WXYZ')`,
      [w.accountId, w.site1.id, secret],
    );
    const page = await html(IntegrationsPage, { client: w.site1.id });
    expect(page).toContain('Connected, ending WXYZ.');
    expect(page).toContain('value="ops@client.example"');
    expect(page).not.toContain(secret);
    expect(page).not.toMatch(/value="https:\/\/hooks/);
  });

  it('X9: `preview` shows routing to a listed user only', async () => {
    vi.stubEnv('V2_AGENCY_TODAY', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', w.manager.id);
    expect(await html(IntegrationsPage)).not.toContain(ROUTES);
    as(w.manager);
    expect(await html(IntegrationsPage)).toContain(ROUTES);
  });

  it('leaves Integrations as it was on an account that is not an agency', async () => {
    as(w.stranger, null);
    const before = await html(IntegrationsPage);
    vi.stubEnv('V2_AGENCY_TODAY', '1');
    expect(await html(IntegrationsPage)).toBe(before);
  });
});

describe('the Today board of a signed-in agency (issue #647)', () => {
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const day = (minutes: number) => ago(minutes).split('T')[0]!;
  const uuid = (n: number) => `6f1c2a8e-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const look = (n: number, siteId: string, over: Record<string, unknown>) =>
    insertRow(h.db, 'looks', {
      id: uuid(n),
      site_id: siteId,
      kind: 'hourly_robots_day',
      day: day(20),
      started_at: ago(20),
      finished_at: ago(20),
      outcome: 'unchanged',
      ...over,
    });
  /** One client's row of the board, as its cells' words. */
  const rowOf = (page: string, host: string) => {
    const rows = [...page.matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)].map((m) =>
      m[1]!
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    );
    return rows.find((x) => x.startsWith(host)) ?? null;
  };

  beforeEach(async () => {
    vi.stubEnv('V2_AGENCY_TODAY', '1');
    // Each test stores its own; the seeded clients have none.
    await h.db.query(`delete from public.looks`);
    await h.db.query(`delete from public.incidents`);
  });

  it('lists the account’s own clients and none of the example ones', async () => {
    const page = await html(AgencyPage);
    for (const site of [w.site1, w.site2]) expect(rowOf(page, site.host)).not.toBeNull();
    expect(page).not.toMatch(/example-(outfitter|dental|bakery|roofing|clinic)/);
    expect(page).not.toContain('27 Dec, 21:40');
    expect(page).toContain('All 2 clients');
  });

  it('a client no look has read is not checked, and is told when one comes only while looks run', async () => {
    const off = await html(AgencyPage);
    expect(rowOf(off, w.site1.host)).toMatch(/Not checked .*No look yet\. /);
    expect(off).toContain('No look has run for your 2 clients yet.');
    expect(off).not.toContain('within the hour');
    vi.stubEnv('V2_MONITORING_ENGINE', '1');
    expect(rowOf(await html(AgencyPage), w.site1.host)).toContain(
      'The first runs within the hour.',
    );
    vi.stubEnv('CRAWL_PAUSED', '1');
    expect(await html(AgencyPage)).not.toContain('within the hour');
  });

  it('says what each client’s stored looks, changes and incidents say, and draws no Check now', async () => {
    await look(1, w.site1.id, { read_count: 3 });
    await look(2, w.site2.id, { outcome: 'failed', reason: 'http_503', failed_count: 1 });
    let page = await html(AgencyPage);
    expect(rowOf(page, w.site1.host)).toContain('Unchanged');
    expect(rowOf(page, w.site2.host)).toMatch(/Not checked .*The site answered 503 at \d\d:\d\d /);
    expect(page).not.toContain('Check now');

    await insertRow(h.db, 'changes', {
      id: uuid(3),
      site_id: w.site1.id,
      check_id: null,
      look_id: uuid(1),
      detected_at: ago(20),
      kind: 'changed',
      subject: 'crawler_access',
      summary: 'robots.txt rules for GPTBot changed: 1 rule added, 0 removed',
      where: 'robots.txt',
      pages_affected: 0,
      ua: 'GPTBot',
      source: 'hourly_robots_read',
    });
    await insertRow(h.db, 'incidents', {
      id: uuid(4),
      site_id: w.site2.id,
      opened_at: ago(60),
      last_seen_at: ago(20),
      level: 'urgent',
      cause_key: 'robots:OAI-SearchBot',
      five_part: {
        what_changed: 'robots.txt now blocks OAI-SearchBot',
        where: 'robots.txt',
        likely_cause: 'An edit',
        next_step: 'Remove the rule',
        what_tested: 'robots.txt',
      },
    });
    await insertRow(h.db, 'incident_deliveries', {
      incident_id: uuid(4),
      site_id: w.site2.id,
      account_id: w.accountId,
      idempotency_key: 'today-board',
      message_kind: 'opened',
      level: 'urgent',
      channel: 'slack',
      destination_hash: 'a'.repeat(64),
      destination_label: '#alerts',
      status: 'sent',
      attempts: 1,
      sent_at: ago(59),
    });
    // While incidents are off none is read, and nobody is said to need the reader.
    page = await html(AgencyPage);
    expect(page).not.toContain('OAI-SearchBot');
    expect(rowOf(page, w.site2.host)).toContain('Not checked');
    vi.stubEnv('V2_MONITORING_ENGINE', '1');
    vi.stubEnv('V2_INCIDENT_ALERTS', '1');
    page = await html(AgencyPage);
    expect(page).toContain('1 of 2 clients needs you');
    expect(rowOf(page, w.site2.host)).toMatch(
      /Changed .*robots\.txt now blocks OAI-SearchBot\. .*By Slack \(#alerts\)\. Client alerts are off\./,
    );
    expect(rowOf(page, w.site1.host)).toMatch(/Changed .*rules for GPTBot changed: 1 rule added/);
    expect(page).toContain(`href="/changes?site=${w.site1.id}"`);
    // Its page is served only with V2_MONITORING_UI on.
    expect(page).not.toContain('/alerts/');
    vi.stubEnv('V2_MONITORING_UI', '1');
    expect(await html(AgencyPage)).toContain(`href="/alerts/${uuid(4)}"`);

    // A seat that covers the first client reads nothing of the second, in a row or in a count.
    as(w.developer);
    const scoped = await html(AgencyPage);
    expect(rowOf(scoped, w.site1.host)).toContain('Changed');
    expect(scoped).not.toContain(w.site2.host);
    expect(scoped).not.toContain('OAI-SearchBot');
    expect(scoped).toContain('1 of 1 client changed in the last day.');
  });

  it('offers Check now on a row not checked, with both monitoring switches on and the site not paused', async () => {
    await look(1, w.site1.id, { read_count: 3 });
    await look(2, w.site2.id, { outcome: 'failed', reason: 'http_503', failed_count: 1 });
    const offered = async () => {
      const page = await html(AgencyPage);
      return [w.site1, w.site2].map((s) => rowOf(page, s.host)?.includes('Check now') ?? null);
    };
    const none = [false, false];
    expect(await offered()).toEqual(none);
    vi.stubEnv('V2_MONITORING_UI', '1');
    expect(await offered()).toEqual(none);
    vi.stubEnv('V2_MONITORING_ENGINE', '1');
    expect(await offered()).toEqual([false, true]);
    vi.stubEnv('V2_MONITORING_UI', '');
    expect(await offered()).toEqual(none);
    vi.stubEnv('V2_MONITORING_UI', '1');
    vi.stubEnv('CRAWL_PAUSED', '1');
    expect(await offered()).toEqual(none);
    vi.stubEnv('CRAWL_PAUSED', '');
    await h.db.query(`update public.sites set paused_reason = 'user' where id = $1`, [w.site2.id]);
    expect(await offered()).toEqual(none);
    await h.db.query(`update public.sites set paused_reason = null where id = $1`, [w.site2.id]);

    // Every role may ask for the sites its seat covers, as for a re-check; the rest are not listed.
    await h.db.query(`delete from public.looks`);
    as(w.developer);
    expect(await offered()).toEqual([true, null]);
  });

  // Issue #786: both are decided for the signed-in user, by the one reader of V2_MONITORING_UI.
  it('at preview, links incidents and offers Check now to a listed user alone, and asks no more', async () => {
    await look(1, w.site1.id, { outcome: 'failed', reason: 'http_503', failed_count: 1 });
    await insertRow(h.db, 'incidents', {
      id: uuid(4),
      site_id: w.site2.id,
      opened_at: ago(60),
      last_seen_at: ago(20),
      level: 'urgent',
      cause_key: 'robots:OAI-SearchBot',
      five_part: {
        what_changed: 'robots.txt now blocks OAI-SearchBot',
        where: 'robots.txt',
        likely_cause: 'An edit',
        next_step: 'Remove the rule',
        what_tested: 'robots.txt',
      },
    });
    vi.stubEnv('V2_MONITORING_ENGINE', '1');
    vi.stubEnv('V2_INCIDENT_ALERTS', '1');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', w.owner.id);
    const board = async (p: Person, ui: string | undefined) => {
      vi.stubEnv('V2_MONITORING_UI', ui);
      as(p);
      h.asked.length = 0;
      const page = await html(AgencyPage);
      expect(page).toContain('robots.txt now blocks OAI-SearchBot');
      return {
        link: page.includes(`href="/alerts/${uuid(4)}"`),
        checkNow: rowOf(page, w.site1.host)!.includes('Check now'),
        asked: h.asked.length,
      };
    };
    const on = { link: true, checkNow: true };
    const off = { link: false, checkNow: false };
    // The manager covers every client too, and is not listed.
    for (const [ui, owner, manager] of [
      ['preview', on, off],
      ['1', on, on],
      [undefined, off, off],
    ] as const) {
      expect(await board(w.owner, ui), `owner at ${ui}`).toMatchObject(owner);
      expect(await board(w.manager, ui), `manager at ${ui}`).toMatchObject(manager);
    }
    const asked = [];
    for (const ui of ['preview', '1', undefined]) asked.push((await board(w.owner, ui)).asked);
    // Off, the page does not read the monitoring status either (issue #696), which is five of these.
    expect(asked).toEqual([23, 23, 18]);

    vi.stubEnv('V2_MONITORING_UI', 'preview');
    h.user = null;
    await expect(html(AgencyPage)).rejects.toThrow('redirect /login?next=%2Fagency');
  });

  it('the client matrix puts a client with an open incident first and says so, from the read its status card makes', async () => {
    vi.stubEnv('V2_MONITORING_UI', '1');
    const clients = async () => {
      h.asked.length = 0;
      const page = await html(AgencyPage, { view: 'clients' });
      const rows = new JSDOM(page).window.document.querySelectorAll(
        'table[aria-label="Client matrix"] tbody tr',
      );
      return {
        hosts: [...rows].map((r) => r.querySelector('a')!.textContent),
        first: rows[0]!.textContent,
        asked: h.asked.length,
      };
    };
    const quiet = await clients();
    // The one listed last with no incident is the one that has it.
    const site = [w.site1, w.site2].find((s) => s.host === quiet.hosts.at(-1))!;
    await insertRow(h.db, 'incidents', {
      id: uuid(5),
      site_id: site.id,
      opened_at: ago(60),
      last_seen_at: ago(20),
      level: 'urgent',
      cause_key: 'robots:OAI-SearchBot',
      five_part: null,
    });
    const open = await clients();
    expect(open.hosts).toEqual([...quiet.hosts].reverse());
    expect(open.first).toContain('Problem: 1 incident open');
    // The status card's own read asks for the page after the incident it found; the matrix asks nothing.
    expect(open.asked - quiet.asked).toBe(1);
  });

  it('a look asked for clears not checked when it read the site, and not when it failed', async () => {
    await look(1, w.site2.id, { outcome: 'failed', reason: 'http_503', failed_count: 1 });
    // More failed presses than a day allows: none hides the scheduled look.
    for (let n = 2; n < 10; n++)
      await look(n, w.site2.id, {
        kind: 'manual_look',
        started_at: ago(12 - n),
        finished_at: ago(12 - n),
        outcome: 'failed',
        reason: 'timeout',
      });
    expect(rowOf(await html(AgencyPage), w.site2.host)).toMatch(
      /Not checked .*The site answered 503 at /,
    );
    await look(10, w.site2.id, {
      kind: 'manual_look',
      started_at: ago(1),
      finished_at: ago(1),
    });
    expect(rowOf(await html(AgencyPage), w.site2.host)).toContain('Unchanged');
  });

  it('leaves out another account’s site, a removed one and a staging copy', async () => {
    const gone = [
      await keptSite(h.db, w.stranger.accountId),
      await keptSite(h.db, w.accountId, { removed_at: ago(5) }),
      await keptSite(h.db, w.accountId, { staging_of_site_id: w.site1.id }),
    ];
    const page = await html(AgencyPage);
    for (const site of gone) {
      expect(page).not.toContain(site.host);
      await h.db.query(`delete from public.sites where id = $1`, [site.id]);
    }
  });

  it('with no client says so', async () => {
    const boss = await person(h.db, 'today-boss');
    as(boss, (await agencyAccount(h.db, boss, 'Summit Digital')).accountId);
    const page = await html(AgencyPage);
    expect(page).toContain('No client site is watched yet');
    expect(page).not.toContain(TODAY);
  });

  it('asks two requests more than the matrix, or four with incidents on, for two clients or five', async () => {
    const asked = async (query: Query) => {
      h.asked.length = 0;
      await html(AgencyPage, query);
      return h.asked.length;
    };
    const [matrix, board] = [await asked({ view: 'clients' }), await asked({})];
    expect(board - matrix).toBe(2);
    vi.stubEnv('V2_MONITORING_ENGINE', '1');
    vi.stubEnv('V2_INCIDENT_ALERTS', '1');
    expect((await asked({})) - matrix).toBe(4);
    const more = [];
    for (let i = 0; i < 3; i++) more.push(await keptSite(h.db, w.accountId));
    expect((await asked({})) - matrix).toBe(4);
    for (const site of more) await h.db.query(`delete from public.sites where id = $1`, [site.id]);
  });
});

// The report itself, and who may open it: app/reports/proof-reports.test.tsx.
describe('V2_PROOF_REPORTS_V1', () => {
  // A check of this month, whatever month the test runs in.
  beforeAll(async () => {
    await h.db.query(`update public.checks set finished_at = now()`);
  });

  it('shows the reports list and opens its proof report, and keeps making reports at ?view=files', async () => {
    const before = await html(ReportsPage);
    vi.stubEnv('V2_PROOF_REPORTS_V1', '1');
    const list = await html(ReportsPage);
    expect(list).toMatch(PROOFS);
    // Every proof report the list opens is a page: one for each of the account's two sites.
    const ids = [...list.matchAll(/href="\/reports\/([\w-]+)"/g)].map((m) => m[1]!);
    expect(new Set(ids).size).toBe(2);
    for (const id of new Set(ids))
      expect(await proof(id)).toContain('What this report did not measure');
    expect(await html(ReportsPage, { view: 'files' })).toBe(before);
  });

  it('shows nothing of the previews’ example, on the list or by its id', async () => {
    vi.stubEnv('V2_PROOF_REPORTS_V1', '1');
    const list = await html(ReportsPage);
    for (const r of LISTED_REPORTS) {
      expect(list).not.toContain(r.host);
      await expect(proof(r.id)).rejects.toBeInstanceOf(NotFound);
    }
  });

  it('answers the current page’s forms and filter on the current page', async () => {
    vi.stubEnv('V2_PROOF_REPORTS_V1', '1');
    for (const query of [{ notice: 'share_made' }, { site: w.site1.id }] as Query[]) {
      expect(await html(ReportsPage, query)).not.toMatch(PROOFS);
    }
  });

  it('leaves Free its reports page and no proof report', async () => {
    as(w.stranger, null);
    const before = await html(ReportsPage);
    vi.stubEnv('V2_PROOF_REPORTS_V1', '1');
    expect(await html(ReportsPage)).toBe(before);
    await expect(proof(`${w.site1.id}-2026-12`)).rejects.toBeInstanceOf(NotFound);
  });

  it('asks a signed-out caller to sign in before a report', async () => {
    vi.stubEnv('V2_PROOF_REPORTS_V1', '1');
    h.user = null;
    await expect(proof(`${w.site1.id}-2026-12`)).rejects.toThrow('redirect /login?next=');
  });
});
