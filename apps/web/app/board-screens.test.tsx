/**
 * Issue #647's switches on the live pages, on PGlite with every migration applied: with a switch off
 * each page is the screen it was, and with it on an agency sees the new one, without losing the
 * current screen's forms. The account is `scopeWorld`'s agency; the stranger's is Free.
 */
import type { PGlite } from '@electric-sql/pglite';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyAllMigrations, freshDb } from '@/__tests__/helpers/pglite-migrations';
import {
  adminOver,
  keptSite,
  scopeWorld,
  sessionOver,
  type Person,
  type ScopeWorld,
} from '@/lib/v2/account/sites-test-support';
import { ROUTING_TABLES } from '@/lib/v2/agency/test-support/routing-schema';
import { pgliteCheckReader } from '@/lib/v2/pipeline/test-support/pglite';

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  chosen: null as string | null,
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
}));
vi.mock('@/lib/supabase/server', () => ({ supabaseServer: async () => sessionOver(h.db, h.user) }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => adminOver(h.db) }));
vi.mock('@/lib/v2/pipeline/load', () => ({ supabaseCheckReader: () => pgliteCheckReader(h.db) }));

import AgencyPage from './agency/page';
import IntegrationsPage from './(account)/settings/integrations/page';
import ReportPage from './reports/[id]/page';
import ReportsPage from './reports/page';
import { DECEMBER_PROOF_ID } from '@/lib/fixtures/v2/proof';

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

const TODAY = 'aria-label="Clients today"';
const ROUTES = 'Where each client’s alerts go';
const PROOFS = 'The December proof report';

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
    expect(reports).not.toContain(PROOFS);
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
    // The only difference with the switch on: the menu's Today entry, marked coming while off,
    // now links to the Today page. Every other part of the client matrix stays identical.
    const coming = before.match(
      /<div class="(\S+) \S+" data-v2-rail-coming=""><span>Today<\/span><span class="[^"]+" data-v2-coming="">coming<\/span><\/div>/,
    );
    expect(coming).not.toBeNull();
    const expected = before.replace(
      coming![0],
      () => '<a class="' + coming![1] + '" href="/agency/today"><span>Today</span></a>',
    );
    expect(await html(AgencyPage, { view: 'clients' })).toBe(expected);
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

describe('V2_PROOF_REPORTS_V1', () => {
  it('shows the reports list and opens its proof report, and keeps making reports at ?view=files', async () => {
    const before = await html(ReportsPage);
    vi.stubEnv('V2_PROOF_REPORTS_V1', '1');
    const list = await html(ReportsPage);
    expect(list).toContain(PROOFS);
    expect(list).toContain(`href="/reports/${DECEMBER_PROOF_ID}"`);
    // Every proof report the list opens is a page.
    const ids = [...list.matchAll(/href="\/reports\/([\w-]+)"/g)].map((m) => m[1]!);
    expect(new Set(ids).size).toBe(3);
    for (const id of new Set(ids))
      expect(await proof(id)).toContain('What this report did not measure');
    await expect(proof('example-bakery-audit')).rejects.toBeInstanceOf(NotFound);
    expect(await html(ReportsPage, { view: 'files' })).toBe(before);
  });

  it('answers the current page’s forms and filter on the current page', async () => {
    vi.stubEnv('V2_PROOF_REPORTS_V1', '1');
    for (const query of [{ notice: 'share_made' }, { site: w.site1.id }] as Query[]) {
      expect(await html(ReportsPage, query)).not.toContain(PROOFS);
    }
  });

  it('leaves Free its reports page and no proof report', async () => {
    as(w.stranger, null);
    const before = await html(ReportsPage);
    vi.stubEnv('V2_PROOF_REPORTS_V1', '1');
    expect(await html(ReportsPage)).toBe(before);
    await expect(proof(DECEMBER_PROOF_ID)).rejects.toBeInstanceOf(NotFound);
  });

  it('asks a signed-out caller to sign in before the fixture’s report', async () => {
    vi.stubEnv('V2_PROOF_REPORTS_V1', '1');
    h.user = null;
    await expect(proof(DECEMBER_PROOF_ID)).rejects.toThrow('redirect /login?next=');
  });
});
