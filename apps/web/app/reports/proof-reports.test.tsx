/**
 * The proof reports on /reports and /reports/[id] from stored rows (issue #647), with
 * V2_PROOF_REPORTS_V1 on: the session and service-role clients are the PostgREST stand-in over PGlite
 * with every migration applied, so row security decides what each seat reads, and each request is
 * counted. The account is `scopeWorld`'s agency with two client sites; the clock stands at 10 December.
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyAllMigrations, freshDb } from '@/__tests__/helpers/pglite-migrations';
import type { Call } from '@/__tests__/helpers/postgrest-pglite';
import { insertRow, ROWS } from '@/__tests__/helpers/v2-check-tables';
import {
  adminOver,
  keptSite,
  scopeWorld,
  sessionOver,
  type Person,
  type ScopeWorld,
} from '@/lib/v2/account/sites-test-support';
import { fixture } from '@/lib/v2/fixtures';
import { pgliteCheckReader } from '@/lib/v2/pipeline/test-support/pglite';

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  chosen: null as string | null,
  /** Each request of the two clients, and each table the paged reader was asked for. */
  log: [] as unknown[][],
  read: [] as string[],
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
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => sessionOver(h.db, h.user, h.log as Call[][]),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => adminOver(h.db, h.log as Call[][]),
}));
vi.mock('@/lib/v2/pipeline/load', () => ({
  supabaseCheckReader: () => {
    const reader = pgliteCheckReader(h.db);
    return {
      ...reader,
      rows: (...args: Parameters<typeof reader.rows>) => {
        h.read.push(args[0]);
        return reader.rows(...args);
      },
    };
  },
}));

import ReportPage from './[id]/page';
import ReportsPage from './(list)/page';

const NOW = '2026-12-10T15:00:00.000Z';
const GRADED = fixture('bad-site').checks.find((c) => c.status === 'finished')!;

let w: ScopeWorld;
let strangersSite: string;
const ids = { first: randomUUID(), last: randomUUID(), pdf: randomUUID(), pending: randomUUID() };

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
  // The database reads this clock too: the account and its sites were kept on 20 October.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-20T06:00:00.000Z') });
  h.db = await freshDb();
  await applyAllMigrations(h.db);
  w = await scopeWorld(h.db);
  strangersSite = (await keptSite(h.db, w.stranger.accountId)).id;
  vi.useRealTimers();
  await graded(ids.first, w.site1.id, '2026-12-02T11:00:00.000Z', 'B- 70', 'C 60');
  await graded(ids.last, w.site1.id, '2026-12-09T11:00:00.000Z', 'B 81.5', 'A- 88');
  await h.db.query(
    `update public.site_fixes set status = 'verified_resolved', last_state = 'not_detected', rank = null,
       affected_pages = 17 where id = $1`,
    [w.site1.fix],
  );
  await insertRow(h.db, 'fix_events', {
    ...ROWS.fix_events(randomUUID(), w.site1.fix, ids.last),
    at: '2026-12-09T11:00:00.000Z',
  });
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
    const day = `2026-12-${String(n).padStart(2, '0')}`;
    await h.db.query(
      `insert into public.looks (site_id, kind, day, started_at, finished_at, outcome, reason)
       values ($1, 'daily_look', $2::date, $3, $3, $4, $5)`,
      n === 5
        ? [w.site1.id, day, `${day}T10:00:00Z`, 'failed', 'no_answer']
        : [w.site1.id, day, `${day}T10:00:00Z`, 'unchanged', null],
    );
  }
  for (const [id, file_state] of [
    [ids.pdf, 'stored'],
    [ids.pending, 'pending'],
  ] as const) {
    await insertRow(h.db, 'reports', {
      ...ROWS.reports(id, w.accountId, w.site1.id, ids.first),
      created_at: '2026-12-03T11:00:00.000Z',
      storage_path: `${w.accountId}/${id}.pdf`,
      file_state,
    });
  }
}, 300_000);
afterAll(async () => h.db?.close());
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) });
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('NEXT_PUBLIC_BASE_URL', 'https://crawlmouse.com');
  vi.stubEnv('V2_PROOF_REPORTS_V1', '1');
  as(w.owner);
  h.log.length = 0;
  h.read.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const as = (p: Pick<Person, 'id' | 'email'>, chosen: string | null = w.accountId) => {
  h.user = { id: p.id, email: p.email };
  h.chosen = chosen;
};
const text = (html: string) =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');
const list = async (query: Record<string, string> = {}) =>
  renderToStaticMarkup(await ReportsPage({ searchParams: Promise.resolve(query) }));
const open = async (id: string) =>
  renderToStaticMarkup(await ReportPage({ params: Promise.resolve({ id }) }));
const opened = (html: string) => [
  ...new Set([...html.matchAll(/href="\/reports\/([\w-]+)"/g)].map((m) => m[1]!)),
];
const december = () => `${w.site1.id}-2026-12`;

/** How many times each table was asked for, over both clients and the paged reader. */
function asked(): Record<string, number> {
  const tables = [...h.log.map((calls) => String((calls as Call[])[0]![1])), ...h.read];
  return Object.fromEntries(
    [...new Set(tables)].sort().map((t) => [t, tables.filter((x) => x === t).length]),
  );
}

describe('the list', () => {
  it('names the newest month’s report with its own numbers, and each row opens a page', async () => {
    const html = await list();
    expect(text(html)).toContain(`The December proof report for ${w.site1.host} is ready.`);
    expect(text(html)).toContain(
      'It covers Tue 1 Dec to Thu 10 Dec: 2 grades, 1 fix proven, 0 incidents and what was watched.',
    );
    expect(html).not.toContain('example-');
    // site2 was checked in October only, as site1 was besides December.
    expect(opened(html)).toEqual([december(), `${w.site1.id}-2026-10`, `${w.site2.id}-2026-10`]);
    for (const id of opened(html))
      expect(await open(id)).toContain('What this report did not measure');
  });

  it('lists an audit report whose file is stored, opening its audit, and not one still being made', async () => {
    const html = await list();
    expect(html).toContain(`href="/audit/${ids.first}"`);
    expect(html).toContain(`href="/api/report-files/${ids.pdf}/download"`);
    expect(html).not.toContain(ids.pending);
    expect(html.match(/\/download"/g)).toHaveLength(1);
  });

  it('shows a seat scoped to one site that site’s reports only', async () => {
    as(w.developer);
    const html = await list();
    expect(opened(html)).toEqual([december(), `${w.site1.id}-2026-10`]);
    expect(html).not.toContain(w.site2.host);
  });

  it('makes these requests for two sites: the account’s own, a file-state read and one of each evidence table', async () => {
    await list();
    expect(asked()).toMatchInlineSnapshot(`
      {
        "accounts": 4,
        "alert_rules": 2,
        "changes": 1,
        "checks": 1,
        "fix_events": 1,
        "incidents": 1,
        "looks": 1,
        "member_role": 2,
        "report_schedules": 1,
        "reports": 2,
        "seat_sites": 1,
        "seats": 2,
        "seed_default_alert_rules": 1,
        "site_fixes": 1,
        "sites": 2,
        "subscriptions": 1,
        "users": 1,
        "watched_pages": 1,
      }
    `);
  });
});

describe('one report', () => {
  it('says the site’s own grades, fix, days and pages', async () => {
    const page = text(await open(december()));
    expect(page).toContain(
      `In December, ${w.site1.host} went from D to A- for AI readability, and 1 fix was proven.`,
    );
    for (const said of [
      'B 81.5',
      // October's check: the last before the month, though December had one on the 2nd.
      'was B 79.0 on Tue 20 Oct',
      '9 of 10 days',
      '17 pages affected',
      'No affected page still shows it',
      'No incident is recorded in this period.',
      'No look that read the site is recorded on Sat 5 Dec.',
      'No page is on the site’s watch list.',
    ])
      expect(page).toContain(said);
  });

  it('shows an incident and the change it rests on, in the words stored for it', async () => {
    const [id, lookId] = [randomUUID(), randomUUID()];
    const at = '2026-12-04T10:00:00.000Z';
    await h.db.query(
      `insert into public.incidents (id, site_id, opened_at, last_seen_at, level, cause_key)
       values ($1, $2, $3, $3, 'urgent', 'robots:GPTBot')`,
      [id, w.site1.id, at],
    );
    await h.db.query(
      `insert into public.looks (id, site_id, kind, day, started_at, finished_at, outcome)
       values ($1, $2, 'manual_look', '2026-12-04', $3, $3, 'changed')`,
      [lookId, w.site1.id, at],
    );
    await insertRow(h.db, 'changes', {
      ...ROWS.changes(randomUUID(), w.site1.id, ids.first),
      check_id: null,
      look_id: lookId,
      incident_id: id,
      kind: 'changed',
      severity: null,
      detected_at: at,
      summary: 'robots.txt now blocks GPTBot',
    });
    const page = text(await open(december()));
    await h.db.query(`delete from public.looks where id = $1`, [lookId]);
    await h.db.query(`delete from public.incidents where id = $1`, [id]);
    expect(page).toContain('robots.txt now blocks GPTBot.');
    expect(page).toContain('Still open');
  });

  it('of a month with no check says so', async () => {
    const page = text(await open(`${w.site1.id}-2026-11`));
    expect(page).toContain(`In November, no full audit of ${w.site1.host} was run.`);
    expect(page).toContain('No full audit was run in this period');
  });

  it('makes these requests: the account’s own and one of each evidence table', async () => {
    await open(december());
    expect(asked()).toMatchInlineSnapshot(`
      {
        "accounts": 4,
        "alert_rules": 2,
        "changes": 1,
        "checks": 1,
        "fix_events": 1,
        "incidents": 1,
        "looks": 1,
        "member_role": 2,
        "report_schedules": 1,
        "reports": 1,
        "seat_sites": 1,
        "seats": 2,
        "seed_default_alert_rules": 1,
        "site_fixes": 1,
        "sites": 2,
        "subscriptions": 1,
        "users": 1,
        "watched_pages": 1,
      }
    `);
  });
});

describe('who may open one', () => {
  it('404s another account’s site, a site of no account, a month to come and one with no such day', async () => {
    for (const id of [
      `${strangersSite}-2026-12`,
      `${randomUUID()}-2026-12`,
      `${w.site1.id}-2027-01`,
      `${w.site1.id}-2025-11`,
      `${w.site1.id}-2026-13`,
      'example-outfitter-december',
    ])
      await expect(open(id)).rejects.toBeInstanceOf(NotFound);
  });

  it('404s a site the seat does not cover, reading nothing of it', async () => {
    as(w.developer);
    await expect(open(`${w.site2.id}-2026-10`)).rejects.toBeInstanceOf(NotFound);
    expect(asked()).not.toHaveProperty('looks');
    expect(await open(december())).toContain('Where it stands');
  });

  it('404s a removed seat and the owner of another account', async () => {
    for (const p of [w.removed, w.stranger]) {
      as(p);
      await expect(open(december())).rejects.toBeInstanceOf(NotFound);
    }
  });

  it('asks a signed-out caller to sign in, on both pages', async () => {
    h.user = null;
    await expect(open(december())).rejects.toThrow(
      `redirect /login?next=%2Freports%2F${december()}`,
    );
    await expect(list()).rejects.toThrow('redirect /login?next=%2Freports');
  });

  it('leaves Free its page, and a 404 for its own site’s report', async () => {
    as(w.stranger, null);
    const on = await list();
    await expect(open(`${strangersSite}-2026-12`)).rejects.toBeInstanceOf(NotFound);
    vi.stubEnv('V2_PROOF_REPORTS_V1', '');
    expect(await list()).toBe(on);
    expect(on).toContain('Reports and exports are made on Pro.');
  });

  it('is a 404 with the switch off, and the list the page it was', async () => {
    const files = await list({ view: 'files' });
    vi.stubEnv('V2_PROOF_REPORTS_V1', '');
    await expect(open(december())).rejects.toBeInstanceOf(NotFound);
    expect(await list()).toBe(files);
  });
});
