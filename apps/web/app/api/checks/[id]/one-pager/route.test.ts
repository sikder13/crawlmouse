import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { PDFDocument } from 'pdf-lib';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordedBuild } from '@/../../packages/engine/fixtures/v2/build/recorded';
import { applyAllMigrations, freshDb } from '@/__tests__/helpers/pglite-migrations';
import {
  adminOver,
  makePaid,
  person,
  sessionOver,
  type Person,
} from '@/lib/v2/account/sites-test-support';
import { REPORT_DOC_COPY } from '@/lib/v2/copy/report-doc';
import { memoryEvidenceStore } from '@/lib/v2/pipeline/test-support/memory-evidence';
import { FIRST, keepSite, persistBuild } from '@/lib/v2/pipeline/test-support/public-checks';

// GET /api/checks/[id]/one-pager (S-540). The session and service-role clients are the PostgREST
// stand-in over PGlite with every migration applied, so the viewer, `seat_may`, row security and the
// rate limit run for real. The audit is the engine's build of its recorded site, on a site no account
// keeps, as a prospect's is. The evidence store is empty and product events are recorded.

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  events: [] as { event: string; distinctId: string; properties: unknown }[],
  /** Whether the rate limiter's own call fails. */
  limiterDown: false,
  /** Whether `seat_may` refuses. Every seat role may export a report, so no real seat is refused. */
  seatRefused: false,
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => {
    const session = sessionOver(h.db, h.user);
    if (!h.seatRefused) return session;
    return new Proxy(session, {
      get: (target, key, receiver) =>
        key === 'rpc'
          ? async (fn: string) => {
              if (fn !== 'seat_may') throw new Error(`the route asked ${fn}`);
              return { data: false, error: null };
            }
          : (Reflect.get(target, key, receiver) as unknown),
    });
  },
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const admin = adminOver(h.db);
    return {
      from: (table: string) => admin.from(table),
      rpc: (fn: string, args: object) =>
        fn === 'increment_rate_limit' && h.limiterDown
          ? Promise.resolve({ data: null, error: { message: 'the limiter is down' } })
          : admin.rpc(fn, args),
    };
  },
}));
vi.mock('@/lib/v2/pipeline/load', async (original) => {
  const { pgliteCheckReader } = await import('@/lib/v2/pipeline/test-support/pglite');
  return {
    ...(await original<typeof import('@/lib/v2/pipeline/load')>()),
    supabaseCheckReader: () => pgliteCheckReader(h.db),
  };
});
vi.mock('@/lib/v2/pipeline/evidence', async (original) => ({
  ...(await original<typeof import('@/lib/v2/pipeline/evidence')>()),
  supabaseEvidenceStore: () => ({
    get: async () => {
      throw new Error('no evidence is stored here');
    },
  }),
}));
vi.mock('@/lib/analytics-server', async (original) => ({
  ...(await original<typeof import('@/lib/analytics-server')>()),
  captureServerEvent: async (_cookie: unknown, event: (typeof h.events)[number]) => {
    h.events.push(event);
  },
}));

import { GET } from './route';

const HOST = recordedBuild().site.host;
let agency: Person;
let pro: Person;
let free: Person;
let running: string;

beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
  await persistBuild(h.db, memoryEvidenceStore(), recordedBuild());
  // The recorded audit is dated in the past, so its 72 hours are put ahead of the clock here.
  await h.db.query(`update public.checks set expires_at = now() + interval '1 day' where id = $1`, [
    FIRST,
  ]);
  agency = await person(h.db, 'agency');
  pro = await person(h.db, 'pro');
  free = await person(h.db, 'free');
  await makePaid(h.db, agency.accountId, 'agency');
  await makePaid(h.db, pro.accountId, 'pro');
  running = randomUUID();
  const site = randomUUID();
  await h.db.query(`insert into public.sites (id, host) values ($1, 'running.example')`, [site]);
  await h.db.query(
    `insert into public.checks (id, site_id, status, trigger, grade_version, queued_at, started_at,
                                progress)
     values ($1, $2, 'running', 'manual', '2.0.0', now(), now(), '{}'::jsonb)`,
    [running, site],
  );
}, 300_000);
afterAll(async () => {
  await h.db?.close();
});

beforeEach(async () => {
  h.user = null;
  h.events.length = 0;
  h.limiterDown = false;
  h.seatRefused = false;
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  await h.db.query(`delete from public.rate_limits where bucket_key like 'one-pager:%'`);
});
afterEach(() => vi.unstubAllEnvs());

const as = (p: Person | null) => {
  h.user = p && { id: p.id, email: p.email };
};
const get = (id: string = FIRST) =>
  GET(new Request(`https://crawlmouse.com/api/checks/${id}/one-pager`), {
    params: Promise.resolve({ id }),
  });
const refusal = async (res: Response) => [res.status, await res.json()];

describe('GET /api/checks/[id]/one-pager', () => {
  it('gives an agency a one-page PDF of a prospect’s finished audit: the site, the main findings and the next step', async () => {
    as(agency);
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const day = new Date().toISOString().slice(0, 10);
    expect(res.headers.get('content-disposition')).toBe(
      `attachment; filename="crawlmouse-${HOST}-${day}-summary.pdf"`,
    );

    const bytes = new Uint8Array(await res.arrayBuffer());
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const pdf = await pdfjs.getDocument({ data: bytes, useSystemFonts: false }).promise;
    const { items } = await (await pdf.getPage(1)).getTextContent();
    const flat = (s: string) => s.replace(/\s+/g, '');
    const text = flat(items.map((i) => ('str' in i ? i.str : '')).join(' '));
    for (const part of [HOST, REPORT_DOC_COPY.findings, REPORT_DOC_COPY.nextStep]) {
      expect(text).toContain(flat(part));
    }
  });

  it('records that one was made, and writes no report', async () => {
    as(agency);
    expect((await get()).status).toBe(200);
    expect(h.events.map((e) => [e.event, e.properties])).toEqual([
      ['report_generated', { kind: 'prospect_one_pager', format: 'pdf' }],
    ]);
    const { rows } = await h.db.query(`select id from public.reports`);
    expect(rows).toEqual([]);
  });

  it('is a 401 signed out', async () => {
    expect(await refusal(await get())).toEqual([401, { code: 'auth_required' }]);
  });

  it('is a 402 on Pro and on Free', async () => {
    for (const p of [pro, free]) {
      as(p);
      expect(await refusal(await get())).toEqual([
        402,
        { code: 'upgrade_required', gate: 'agencyBranding' },
      ]);
    }
    expect(h.events).toEqual([]);
  });

  it('is a 403 for a seat that may not export a report', async () => {
    as(agency);
    h.seatRefused = true;
    expect(await refusal(await get())).toEqual([403, { code: 'role_refused' }]);
  });

  it('is a 404 for another account’s kept audit, the same as for no audit at all', async () => {
    await keepSite(h.db, recordedBuild().site.id, pro.accountId);
    try {
      as(agency);
      const theirs = await refusal(await get());
      expect(theirs).toEqual([404, { code: 'not_found' }]);
      expect(await refusal(await get(randomUUID()))).toEqual(theirs);
      expect(await refusal(await get('not-an-id'))).toEqual(theirs);
      expect(h.events).toEqual([]);
    } finally {
      await h.db.query(`update public.sites set account_id = null where id = $1`, [
        recordedBuild().site.id,
      ]);
    }
  });

  it('is a 409 for an audit that has not finished', async () => {
    as(agency);
    expect(await refusal(await get(running))).toEqual([409, { code: 'not_ready' }]);
    expect(h.events).toEqual([]);
  });

  it('is a 429 past thirty in an hour, and when the limiter cannot answer', async () => {
    as(agency);
    // An audit that has not finished spends the bound as a file does, and draws nothing.
    for (let i = 0; i < 30; i++) expect((await get(running)).status).toBe(409);
    const over = await get();
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await refusal(over)).toEqual([429, { code: 'rate_limited' }]);

    await h.db.query(`delete from public.rate_limits where bucket_key like 'one-pager:%'`);
    h.limiterDown = true;
    expect((await get()).status).toBe(429);
  });

  it('is a 404 with the flag off, or with the agency features hidden or marked coming', async () => {
    as(agency);
    for (const value of ['agency_white_label', 'agency_white_label:coming']) {
      vi.stubEnv('V2_HIDE_FEATURES', value);
      expect((await get()).status).toBe(404);
    }
    vi.stubEnv('V2_HIDE_FEATURES', '');
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    expect((await get()).status).toBe(404);
  });
});
