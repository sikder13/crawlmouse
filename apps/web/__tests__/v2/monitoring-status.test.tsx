/**
 * Issue #696: the monitoring status on the dashboard, the site page and the agency's own pages of
 * each, by each page's export on PGlite with every migration applied. The session is the caller's, so
 * row security and column grants decide what it reads.
 */
import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { JSDOM } from 'jsdom';
import { randomUUID } from 'node:crypto';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  adminOver,
  keptSite,
  makePaid,
  person,
  scopeWorld,
  sessionOver,
  type Person,
  type ScopeWorld,
} from '../../lib/v2/account/sites-test-support';
import { applyAllMigrations, freshDb } from '../helpers/pglite-migrations';
import type { Call } from '../helpers/postgrest-pglite';
import { settled } from '../helpers/settled';

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  /** The switcher cookie's value on this request, or null for none. */
  chosen: null as string | null,
  log: [] as unknown[][],
  /** A table whose session reads fail. */
  broken: null as string | null,
  reported: [] as unknown[],
}));

vi.mock('server-only', () => ({}));
vi.mock('@sentry/nextjs', () => ({
  captureException: (e: unknown) => void h.reported.push(e),
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'cm_account' && h.chosen !== null ? { name, value: h.chosen } : undefined,
  }),
  headers: async () => new Headers(),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  notFound: () => {
    throw new Error('not found');
  },
  useRouter: () => ({ refresh: () => undefined, push: () => undefined }),
  usePathname: () => '/dashboard',
}));
vi.mock('@/lib/v2/rewrite-target', () => ({ reachedByRewrite: async () => true }));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => {
    const session = sessionOver(h.db, h.user, h.log as Call[][]);
    return {
      ...session,
      auth: session.auth,
      from: (table: string) => session.from(table === h.broken ? 'no_such_table' : table),
    } as unknown as SupabaseClient;
  },
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => adminOver(h.db, h.log as Call[][]),
}));

import AgencyPage from '../../app/agency/(list)/page';
import ClientPage from '../../app/agency/clients/[siteId]/page';
import DashboardPage from '../../app/dashboard/v2/page';
import SitePage from '../../app/sites/[id]/page';
import { readToday } from '../../lib/v2/account/timeline-read';

const STATUS_TABLES = ['changes', 'looks', 'incidents'];
/**
 * Tomorrow, 17:00 UTC: after everything the database's own clock dates, and at an hour whose hour
 * before is the same day in each zone the accounts here have.
 */
const NOON = new Date(new Date(Date.now() + 86_400_000).setUTCHours(17, 0, 0, 0));
const ago = (hours: number) => new Date(NOON.getTime() - hours * 3_600_000).toISOString();

/** The account with two checked sites; `on` moves it between the plans. */
let w: ScopeWorld;
/** Another account, on Pro. */
let other: Person;
let free: Person;
let freeSite: string;

const on = (tier: 'pro' | 'agency') => makePaid(h.db, w.accountId, tier);

const look = (site: string, hours: number, outcome = 'unchanged') =>
  h.db.query(
    `insert into public.looks (site_id, kind, day, started_at, finished_at, outcome)
     values ($1, 'manual_look', $2::timestamptz::date, $2, $2, $3)`,
    [site, ago(hours), outcome],
  );
async function openIncident(site: string, level = 'urgent', hours = 1): Promise<string> {
  const id = randomUUID();
  await h.db.query(
    `insert into public.incidents (id, site_id, opened_at, last_seen_at, level, cause_key, five_part)
     values ($1, $2, $3, $3, $4, $5, $6)`,
    [
      id,
      site,
      ago(hours),
      level,
      `cause-${id}`,
      JSON.stringify({
        what_changed: 'a',
        where: 'b',
        likely_cause: 'c',
        next_step: 'd',
        what_tested: 'e',
      }),
    ],
  );
  return id;
}

beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
  w = await scopeWorld(h.db);
  other = await person(h.db, 'other');
  await makePaid(h.db, other.accountId, 'pro');
  free = await person(h.db, 'free');
  freeSite = (await keptSite(h.db, free.accountId)).id;
}, 300_000);
afterAll(async () => {
  await h.db?.close();
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOON);
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  h.user = null;
  h.chosen = null;
  h.broken = null;
  h.reported = [];
  await h.db.query('delete from public.looks');
  await h.db.query('delete from public.incidents');
});

const none = Promise.resolve({});
const PAGES = {
  dashboard: () => DashboardPage({ searchParams: none }),
  site: (id: string) => SitePage({ params: Promise.resolve({ id }), searchParams: none }),
  matrix: () => AgencyPage({ searchParams: none }),
  client: (siteId: string) =>
    ClientPage({ params: Promise.resolve({ siteId }), searchParams: none }),
};

/** A page as `p` gets it, acting in their default account: its document, and the tables it read. */
async function open(p: Person, page: () => Promise<unknown>, ui: '1' | 'preview' | '' = '1') {
  vi.stubEnv('V2_MONITORING_UI', ui);
  h.user = { id: p.id, email: p.email };
  h.log = [];
  // With what the page streams after its first screen, so every read of it is in the log.
  const html = renderToStaticMarkup((await settled(await page())) as ReactElement);
  const main = new JSDOM(html).window.document.querySelector('main')!;
  return {
    main,
    html: main.innerHTML,
    tables: h.log.map((calls) => (calls as Call[])[0]![1] as string),
  };
}

/** Each line drawn: its state, its sentence, and where its way on goes ("button" for a press). */
const lines = (main: Element) =>
  [...main.querySelectorAll('[data-v2-status-line]')].map((el) => ({
    state: el.getAttribute('data-v2-status-line'),
    says: el.querySelector('p')!.textContent,
    on: [...el.querySelectorAll('a, button')].map((a) => [
      a.textContent,
      a.getAttribute('href') ?? 'button',
    ]),
  }));

const timeline = (site: string) => `/timeline?site=${site}`;
const UNCHECKED = {
  state: 'unchecked',
  says: 'Not checked today, so we cannot say whether anything changed.',
  on: [['Check now', 'button']],
};
const UNREAD = 'Today’s status could not be read, so we cannot say whether anything changed.';

describe.each([
  ['the Pro dashboard', 'pro', () => PAGES.dashboard()],
  ['the site page', 'pro', () => PAGES.site(w.site1.id)],
  ['the Agency dashboard', 'agency', () => PAGES.dashboard()],
  ['the client matrix', 'agency', () => PAGES.matrix()],
  ['the client page', 'agency', () => PAGES.client(w.site1.id)],
] as const)('the monitoring status on %s', (_name, tier, page) => {
  beforeAll(() => on(tier));

  const first = async (ui?: '1' | 'preview' | '') => {
    const { site1 } = w;
    const { main } = await open(w.owner, page, ui);
    // On a list, the row of the first site; on a page of one site, its line.
    const row = [...main.querySelectorAll('[data-v2-monitoring-status] tbody tr')].find(
      (tr) => tr.querySelector('th')!.textContent === site1.host,
    );
    return lines(row ?? main);
  };

  it('says today is unchanged, and leads to the site’s timeline', async () => {
    await look(w.site1.id, 1);
    const [line] = await first();
    expect(line).toMatchObject({
      state: 'unchanged',
      on: [['Open the timeline', timeline(w.site1.id)]],
    });
    expect(line!.says).toMatch(/^Checked today at 16:00 UTC, and nothing has changed today\.$/);
  });

  it('says an incident is open, and leads to the one worth the most', async () => {
    const { site1 } = w;
    await look(site1.id, 1);
    const urgent = await openIncident(site1.id, 'urgent', 5);
    await openIncident(site1.id, 'worth_knowing', 1);
    expect(await first()).toEqual([
      {
        state: 'urgent',
        says: '2 incidents are open.',
        on: [['Open the incident', `/alerts/${urgent}`]],
      },
    ]);
  });

  it('says today was not checked, and offers "Check now"', async () => {
    // Two days ago is not today.
    await look(w.site1.id, 48);
    expect(await first()).toEqual([UNCHECKED]);
  });

  it.each(STATUS_TABLES)('still renders when %s cannot be read, and says so', async (table) => {
    const { owner, site1 } = w;
    await look(site1.id, 1);
    // `changes` is read for the page itself too, by the service role: only the status's own fails.
    h.broken = table;
    const { main } = await open(owner, page);
    const drawn = lines(main);
    expect(drawn.length).toBeGreaterThan(0);
    for (const l of drawn) expect([l.state, l.says]).toEqual(['unchecked', UNREAD]);
    expect(main.querySelector('[data-v2-monitoring-status]')!.textContent).not.toMatch(
      /nothing has changed|Check now/,
    );
    const own = h.reported.filter((e) => String(e).includes(`status: ${table}`));
    expect(own).toHaveLength(1);
  });

  it('is not drawn, and nothing is read for it, with the switch off or previewed by others', async () => {
    const { owner } = w;
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', randomUUID());
    const off = await open(owner, page, '');
    const others = await open(owner, page, 'preview');
    expect(lines(off.main)).toEqual([]);
    expect(off.html).not.toContain('data-v2-monitoring-status');
    expect(others.html).toBe(off.html);
    expect(others.tables).toEqual(off.tables);
    expect(off.tables.filter((t) => t === 'looks' || t === 'incidents')).toEqual([]);
    // The switch on adds its own reads and takes none away.
    const on = await open(owner, page);
    expect(on.tables.length - off.tables.length).toBe(3);
  });

  it('is drawn for a listed user at preview', async () => {
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', w.owner.id);
    expect(await first('preview')).toEqual([UNCHECKED]);
  });
});

describe('the monitoring status and the plan', () => {
  it('is not on Free’s pages, and reads nothing for them', async () => {
    for (const page of [() => PAGES.dashboard(), () => PAGES.site(freeSite)]) {
      const { html, tables } = await open(free, page);
      expect(html).not.toContain('data-v2-monitoring-status');
      expect(tables.filter((t) => t === 'looks' || t === 'incidents')).toEqual([]);
    }
  });

  it('is not on a site page read from another account, where "Check now" would be refused', async () => {
    await on('agency');
    for (const page of [() => PAGES.site(w.site1.id), () => PAGES.client(w.site1.id)]) {
      h.chosen = w.manager.accountId;
      const visiting = await open(w.manager, page);
      expect(visiting.html).toContain(w.site1.id);
      expect(lines(visiting.main)).toEqual([]);
      h.chosen = w.accountId;
      expect(lines((await open(w.manager, page)).main)).toEqual([UNCHECKED]);
    }
  });
});

describe('the dashboard’s list', () => {
  beforeAll(() => on('pro'));

  it('has a row for each watched site, named by its host, and none for a staging or paused one', async () => {
    const staging = await keptSite(h.db, w.accountId, { staging_of_site_id: w.site1.id });
    const paused = await keptSite(h.db, w.accountId);
    await h.db.query(`update public.sites set paused_reason = 'user' where id = $1`, [paused.id]);
    try {
      await look(w.site2.id, 1);
      const { main } = await open(w.owner, PAGES.dashboard);
      const rows = [...main.querySelectorAll('[data-v2-monitoring-status] tbody tr')].map((tr) => [
        tr.querySelector('th')!.textContent,
        lines(tr)[0]!.state,
      ]);
      expect(rows.sort()).toEqual(
        [
          [w.site1.host, 'unchecked'],
          [w.site2.host, 'unchanged'],
        ].sort(),
      );
    } finally {
      await h.db.query('delete from public.sites where id = any($1)', [[staging.id, paused.id]]);
    }
  });

  it('makes as many calls for several sites as for one', async () => {
    const added: string[] = [];
    const counts: Record<number, { status: number; page: number }> = {};
    const count = async (sites: number) => {
      const { main, tables } = await open(w.owner, PAGES.dashboard);
      expect(lines(main)).toHaveLength(sites);
      const off = await open(w.owner, PAGES.dashboard, '');
      counts[sites] = { status: tables.length - off.tables.length, page: off.tables.length };
    };
    const mark = async (site: string) => {
      await look(site, 1);
      await openIncident(site);
    };
    await h.db.query(`update public.sites set paused_reason = 'user' where id = $1`, [w.site2.id]);
    try {
      await mark(w.site1.id);
      await count(1);
      await h.db.query(`update public.sites set paused_reason = null where id = $1`, [w.site2.id]);
      await mark(w.site2.id);
      for (let i = 0; i < 3; i++) {
        const { id } = await keptSite(h.db, w.accountId);
        added.push(id);
        await mark(id);
      }
      await count(5);
      // Each list is read until an empty page: looks and incidents take two calls, changes one.
      expect([counts[1]!.status, counts[5]!.status]).toEqual([5, 5]);
    } finally {
      await h.db.query('delete from public.looks');
      await h.db.query('delete from public.incidents');
      await h.db.query('delete from public.sites where id = any($1)', [added]);
      await h.db.query(`update public.sites set paused_reason = null where id = $1`, [w.site2.id]);
    }
  });

  it('and the site page make the calls the pull request states, before and after', async () => {
    await look(w.site1.id, 1);
    await openIncident(w.site1.id);
    const calls = async (page: () => Promise<unknown>) => [
      (await open(w.owner, page, '')).tables.length,
      (await open(w.owner, page)).tables.length,
    ];
    expect({
      dashboard: await calls(PAGES.dashboard),
      site: await calls(() => PAGES.site(w.site1.id)),
      // The site page asks only which fixes have a packet; "Copy all as one prompt" reads the
      // packets when pressed (issue #683). The status line adds five calls to each page.
    }).toEqual({ dashboard: [26, 31], site: [36, 41] });
  });

  it('leaves the audit button as it is: a post to the site’s checks', async () => {
    for (const [page, ui] of [
      [PAGES.dashboard, '1'],
      [PAGES.dashboard, ''],
      [() => PAGES.site(w.site1.id), '1'],
      [() => PAGES.site(w.site1.id), ''],
    ] as const) {
      const { main } = await open(w.owner, page, ui);
      const form = main.querySelector(`form[action="/api/sites/${w.site1.id}/checks"]`)!;
      expect(form.getAttribute('method')).toBe('post');
      expect(form.querySelector('button[type="submit"]')).not.toBeNull();
      // "Check now" is no form: it posts to the manual-look route by itself.
      expect(
        main.querySelector('[data-v2-manual-look] form, form [data-v2-manual-look]'),
      ).toBeNull();
    }
  });
});

describe('readToday', () => {
  it('reads with the caller’s session: another account’s sites answer with nothing', async () => {
    await look(w.site1.id, 1);
    await openIncident(w.site1.id);
    const as = (p: Person) =>
      readToday(sessionOver(h.db, { id: p.id, email: p.email }), [w.site1.id], NOON);
    expect((await as(w.owner)).get(w.site1.id)).toMatchObject({
      looks: [{ kind: 'manual_look' }],
      incidents: [{ level: 'urgent' }],
    });
    expect((await as(other)).get(w.site1.id)).toEqual({
      events: [],
      looks: [],
      incidents: [],
    });
  });

  it('reads a change of today, and none of an earlier day', async () => {
    const ids: string[] = [];
    for (const hours of [1, 72]) {
      const id = randomUUID();
      const lookId = randomUUID();
      ids.push(id);
      await h.db.query(
        `insert into public.looks (id, site_id, kind, day, started_at, finished_at, outcome)
         values ($1, $2, 'daily_look', $3::timestamptz::date, $3, $3, 'changed')`,
        [lookId, w.site1.id, ago(hours)],
      );
      await h.db.query(
        `insert into public.changes (id, site_id, look_id, detected_at, kind, subject, summary, "where",
           pages_affected, grade_deltas, source)
         values ($1, $2, $3, $4, 'changed', 'page_state', 'a change', '/', 1, '[]', 'daily_look')`,
        [id, w.site1.id, lookId, ago(hours)],
      );
    }
    try {
      const { id, email } = w.owner;
      const read = await readToday(sessionOver(h.db, { id, email }), [w.site1.id], NOON);
      const { events } = read.get(w.site1.id)!;
      expect(events.map((e) => e.id)).toEqual([ids[0]]);
      expect(events[0]).not.toHaveProperty('subject');
    } finally {
      await h.db.query('delete from public.changes where id = any($1)', [ids]);
    }
  });
});
