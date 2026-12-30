/**
 * /reports/[id]'s layout (issue #733), on PGlite with every migration applied: it refuses a report the
 * caller may not open, above the folder's loading boundary, and what it read is not read again by the
 * page, which alone records the view. Where the boundaries stand is
 * `__tests__/v2/detail-loading-boundaries.test.ts`'s.
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { applyAllMigrations, freshDb } from '@/__tests__/helpers/pglite-migrations';
import type { Call } from '@/__tests__/helpers/postgrest-pglite';
import { newRequest } from '@/__tests__/helpers/request-cache';
import { insertRow, ROWS } from '@/__tests__/helpers/v2-check-tables';
import {
  adminOver,
  scopeWorld,
  sessionOver,
  type ClientSite,
  type Person,
  type ScopeWorld,
} from '@/lib/v2/account/sites-test-support';
import type { ReportDoc } from '@/lib/v2/reports/generate';

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  /** Each request sent to the database, by the caller's client or the service role's. */
  calls: [] as Call[][],
  objects: new Map<string, string>(),
  downloads: [] as string[],
  capture: vi.fn(async (..._a: unknown[]) => undefined),
}));

vi.mock('server-only', () => ({}));
vi.mock('react', async (original) =>
  (await import('@/__tests__/helpers/request-cache')).withRequestCache(await original()),
);
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => sessionOver(h.db, h.user, h.calls),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    ...adminOver(h.db, h.calls),
    storage: {
      from: () => ({
        download: async (path: string) => {
          h.downloads.push(path);
          const body = h.objects.get(path);
          return body === undefined
            ? { data: null, error: { message: 'not found' } }
            : { data: new Blob([body]), error: null };
        },
      }),
    },
  }),
}));
vi.mock('@/lib/v2/agency/events', async (original) => ({
  ...(await original<typeof import('@/lib/v2/agency/events')>()),
  agencyCaptureFor: () => h.capture,
}));

import ReportLayout from './layout';
import ReportPage from './page';

const CHILD = 'the page';
const NOT_FOUND = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };
const DOC: ReportDoc = {
  title: 'Before and after',
  lines: ['client.example'],
  sections: [],
  notMeasured: [],
  footer: { text: 'Checked with Crawlmouse', href: 'https://crawlmouse.com/' },
};

let w: ScopeWorld;
/** Of client 1: a proof page, a PDF, and a proof page whose document is not stored. */
const ids = { proof: randomUUID(), pdf: randomUUID(), pending: randomUUID() };

async function report(id: string, site: ClientSite, format: 'html' | 'pdf', stored = true) {
  const path = `${w.accountId}/${id}`;
  await insertRow(h.db, 'reports', {
    ...ROWS.reports(id, w.accountId, site.id, site.check),
    kind: format === 'html' ? 'compare' : 'audit_pdf',
    format,
    storage_path: path,
    file_state: stored ? 'stored' : 'pending',
  });
  if (stored) h.objects.set(path, format === 'html' ? JSON.stringify(DOC) : '%PDF');
}

beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
  w = await scopeWorld(h.db);
  await report(ids.proof, w.site1, 'html');
  await report(ids.pdf, w.site1, 'pdf');
  await report(ids.pending, w.site1, 'html', false);
}, 300_000);
afterAll(async () => {
  await h.db?.close();
});
afterEach(() => vi.unstubAllEnvs());

/** A new request from `p`, or from a signed-out caller. */
function request(p: Person | null, flag = '1') {
  vi.stubEnv('V2_CHECKS_PUBLIC', flag);
  h.user = p && { id: p.id, email: p.email };
  h.calls.length = 0;
  h.downloads.length = 0;
  h.capture.mockClear();
  newRequest();
}
const layout = (id: string) => ReportLayout({ children: CHILD, params: Promise.resolve({ id }) });
const page = (id: string) => ReportPage({ params: Promise.resolve({ id }) });
const tables = () => h.calls.map((r) => r[0]![1]);

describe('/reports/[id] layout', () => {
  it('is a 404 with V2_CHECKS_PUBLIC off, even for the owner, before any read', async () => {
    request(w.owner, '');
    await expect(layout(ids.proof)).rejects.toMatchObject(NOT_FOUND);
    expect(h.calls).toEqual([]);
  });

  it('sends a signed-out caller to sign in and back to the same report, with no read', async () => {
    request(null);
    const back = {
      digest: expect.stringContaining(
        `;/login?next=${encodeURIComponent(`/reports/${ids.proof}`)};`,
      ),
    };
    await expect(layout(ids.proof)).rejects.toMatchObject(back);
    await expect(page(ids.proof)).rejects.toMatchObject(back);
    expect(h.calls).toEqual([]);
  });

  it('is a 404 for a malformed id, with no read', async () => {
    request(w.owner);
    await expect(layout('not-an-id')).rejects.toMatchObject(NOT_FOUND);
    expect(h.calls).toEqual([]);
  });

  it('a report that is not the caller’s to open is the same 404 as one that does not exist', async () => {
    const cases: [string, Person, string][] = [
      ['no such report', w.owner, randomUUID()],
      ['another account’s report', w.stranger, ids.proof],
      ['a removed seat’s report', w.removed, ids.proof],
      ['a report that is not a proof page', w.owner, ids.pdf],
    ];
    for (const [what, p, id] of cases) {
      request(p);
      await expect(layout(id), what).rejects.toMatchObject(NOT_FOUND);
      // Refused at the first read, made as the caller, so nothing tells the cases apart.
      expect(tables(), what).toEqual(['reports']);
      expect(h.downloads, what).toEqual([]);
    }
  });

  it('a report of a client the seat does not cover is that 404 too', async () => {
    const theirs = randomUUID();
    await report(theirs, w.site2, 'html');
    request(w.developer);
    await expect(layout(theirs)).rejects.toMatchObject(NOT_FOUND);
    request(w.owner);
    await expect(layout(theirs)).resolves.toBe(CHILD);
  });

  it('a proof page whose document is not stored is a 404', async () => {
    request(w.owner);
    await expect(layout(ids.pending)).rejects.toMatchObject(NOT_FOUND);
    expect(h.downloads).toEqual([]);
  });

  it('lets through the owner and a developer whose seat covers the report’s client', async () => {
    for (const p of [w.owner, w.developer]) {
      request(p);
      await expect(layout(ids.proof)).resolves.toBe(CHILD);
    }
  });
});

describe('what one request does', () => {
  it('the layout adds no database call and no file read to the page’s own', async () => {
    request(w.owner);
    await page(ids.proof);
    const alone = tables();
    expect(h.downloads).toHaveLength(1);

    request(w.owner);
    await layout(ids.proof);
    // The report as the caller, then its stored object's name.
    expect(tables()).toEqual(['reports', 'reports']);
    await page(ids.proof);
    expect(tables()).toEqual(alone);
    // The page's one more is the seat's theme.
    expect(alone).toEqual(['reports', 'reports', 'seats']);
    expect(h.downloads).toHaveLength(1);
  });

  it('proof_viewed is recorded once, by the page and not by the layout', async () => {
    request(w.owner);
    await layout(ids.proof);
    expect(h.capture).not.toHaveBeenCalled();
    expect(renderToStaticMarkup(await page(ids.proof))).toContain('Before and after');
    expect(h.capture.mock.calls).toEqual([
      ['proof_viewed', { accountId: w.accountId, userId: w.owner.id }, { via: 'account' }],
    ]);
  });
});
