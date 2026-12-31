/**
 * Issue #696: /timeline and what /changes does beside it, each page's own export on PGlite with every
 * migration applied. The session is the caller's, so row security and column grants decide its reads.
 */
import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { JSDOM } from 'jsdom';
import { randomUUID } from 'node:crypto';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { applyAllMigrations, freshDb } from '../../__tests__/helpers/pglite-migrations';
import { postgrestOver, type Call } from '../../__tests__/helpers/postgrest-pglite';
import { insertRow, prepareMeasurement, ROWS } from '../../__tests__/helpers/v2-check-tables';
import {
  adminOver,
  keptSite,
  makePaid,
  person,
  sessionOver,
  type Person,
} from '../../lib/v2/account/sites-test-support';

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  log: [] as unknown[][],
  /** A table whose reads fail. */
  broken: null as string | null,
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error('redirect'), { digest: `NEXT_REDIRECT;${to}` });
  },
  notFound: () => {
    throw Object.assign(new Error('not found'), { digest: '404' });
  },
  useRouter: () => ({ refresh: () => undefined, push: () => undefined }),
  usePathname: () => '/timeline',
}));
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

import ChangesPage from '../changes/page';
import { readTimeline } from '../../lib/v2/account/timeline-read';
import { dayDate } from '../../lib/v2/format';
import TimelinePage from './page';

const HISTORY = ['changes', 'looks', 'incident_deliveries', 'incidents', 'checks'];
const HOUR_MS = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR_MS).toISOString();

interface Owner extends Person {
  site: { id: string; host: string };
}
let pro: Owner;
let agency: Owner;
let free: Owner;
let bare: Person;
let second: { id: string; host: string };
let removed: { id: string; host: string };
let incident: string;

/** One look, change, message and open incident of the site. */
async function records(o: Owner, mark: string): Promise<string> {
  const [look, incidentId] = [randomUUID(), randomUUID()];
  await h.db.query(
    `insert into public.looks (id, site_id, kind, day, started_at, finished_at, outcome, crawler_access)
     values ($1, $2, 'daily_look', $3::timestamptz::date, $3, $3, 'changed', '{"GPTBot":"allowed"}')`,
    [look, o.site.id, ago(1)],
  );
  await h.db.query(
    `insert into public.incidents (id, site_id, opened_at, last_seen_at, level, cause_key, five_part)
     values ($1, $2, $3, $3, 'urgent', $4, $5)`,
    [
      incidentId,
      o.site.id,
      ago(1),
      `cause-${mark}`,
      JSON.stringify({
        what_changed: `${mark} what changed`,
        where: 'w',
        likely_cause: 'c',
        next_step: 'n',
        what_tested: 't',
      }),
    ],
  );
  await h.db.query(
    `insert into public.changes (site_id, look_id, incident_id, detected_at, kind, subject, summary,
       "where", pages_affected, grade_deltas, source)
     values ($1, $2, $3, $4, 'changed', 'page_state', $5, '/', 1, '[]', 'daily_look')`,
    [o.site.id, look, incidentId, ago(1), `${mark} change`],
  );
  await h.db.query(
    `insert into public.incident_deliveries (incident_id, site_id, account_id, idempotency_key,
       message_kind, level, channel, destination_hash, destination_label, status, attempts, sent_at)
     values ($1, $2, $3, $4, 'opened', 'urgent', 'email', $5, $6, 'sent', 1, $7)`,
    [
      incidentId,
      o.site.id,
      o.accountId,
      `key-${mark}`,
      'a'.repeat(64),
      `${mark}@told.example`,
      ago(1),
    ],
  );
  return incidentId;
}

beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
  await prepareMeasurement(h.db);
  const owner = async (tag: string): Promise<Owner> => {
    const p = await person(h.db, tag);
    return { ...p, site: await keptSite(h.db, p.accountId) };
  };
  pro = await owner('pro');
  await makePaid(h.db, pro.accountId, 'pro');
  second = await keptSite(h.db, pro.accountId);
  removed = await keptSite(h.db, pro.accountId, { removed_at: ago(2) });
  agency = await owner('agency');
  await makePaid(h.db, agency.accountId, 'agency');
  free = await owner('free');
  bare = await person(h.db, 'bare');
  incident = await records(pro, 'pro');
  await records(agency, 'agency');
  await records(free, 'free');
}, 300_000);
afterAll(async () => {
  await h.db?.close();
});
afterEach(() => {
  vi.unstubAllEnvs();
  h.user = null;
  h.broken = null;
});

type Query = Record<string, string | string[]>;
type Page = (props: { searchParams: Promise<Query> }) => Promise<ReactElement>;
type Switch = '1' | 'preview' | '';

/** What the page answers `p`: its main content, or where it sends them, or 404. */
async function open(
  p: Person | null,
  query: Query = {},
  { ui = '1', page = TimelinePage as Page }: { ui?: Switch; page?: Page } = {},
): Promise<{ answer: string; text: string; html: string }> {
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('V2_MONITORING_UI', ui);
  h.user = p && { id: p.id, email: p.email };
  h.log = [];
  try {
    const html = renderToStaticMarkup(await page({ searchParams: Promise.resolve(query) }));
    const main = new JSDOM(html).window.document.querySelector('main')!;
    return { answer: 'rendered', text: main.textContent ?? '', html: main.innerHTML };
  } catch (e) {
    const { digest } = e as { digest?: string };
    if (!digest) throw e;
    return { answer: digest, text: '', html: '' };
  }
}
const tables = () => h.log.map((calls) => (calls as Call[])[0]![1] as string);
const historyRead = () => tables().filter((t) => HISTORY.includes(t));

describe('/timeline, who may open it', () => {
  it('sends a signed-out caller to sign in, and reads nothing', async () => {
    expect((await open(null)).answer).toMatch(/^NEXT_REDIRECT;\/login.*timeline/);
    expect(tables()).toEqual([]);
  });

  it('is a 404 with the switch off, and with the public checks off, and reads no history', async () => {
    expect((await open(pro, {}, { ui: '' })).answer).toBe('404');
    expect(historyRead()).toEqual([]);
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    await expect(
      (TimelinePage as Page)({ searchParams: Promise.resolve({}) }),
    ).rejects.toMatchObject({ digest: '404' });
  });

  it('at preview, opens for a listed user and is a 404 for another', async () => {
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', `someone-else, ${pro.id}`);
    expect((await open(pro, {}, { ui: 'preview' })).answer).toBe('rendered');
    expect((await open(agency, {}, { ui: 'preview' })).answer).toBe('404');
    expect(historyRead()).toEqual([]);
  });

  it('with the switch on, opens for everyone signed in', async () => {
    for (const p of [pro, agency, free, bare]) expect((await open(p)).answer).toBe('rendered');
  });
});

describe('/timeline, which site', () => {
  it('is the account’s first site when none is named, with its own records', async () => {
    const { text, html } = await open(pro);
    expect(text).toContain(pro.site.host);
    expect(text).toContain('pro what changed');
    expect(html).toContain(`href="/alerts/${incident}"`);
    expect(text).toContain('pro change');
    expect(text).toContain('pro@told.example by email at');
    expect(text).toContain('GPTBot');
    expect(text).not.toMatch(/agency|free /);
  });

  it('says when its day-by-day results start, or that there are none yet', async () => {
    const { rows } = await h.db.query<{ timezone: string }>(
      'select timezone from public.accounts where id = $1',
      [pro.accountId],
    );
    const day = dayDate(ago(1), rows[0]!.timezone);
    expect((await open(pro)).text).toContain(`Day-by-day results start on ${day}.`);
    const none = (await open(pro, { site: second.id })).text;
    expect(none).toContain('There are no day-by-day results yet.');
    expect(none).not.toContain('results start on');
  });

  it('is the one named, when it is the account’s', async () => {
    const { html, text } = await open(pro, { site: second.id });
    expect(html).toContain(`<option value="${second.id}" selected=""`);
    expect(text).not.toContain('pro change');
  });

  it('is a 404 for a site of another account, a removed one and a malformed id, and reads no history', async () => {
    const asked: (string | string[])[] = [
      agency.site.id,
      removed.id,
      randomUUID(),
      'not-an-id',
      '',
      `${pro.site.id}'--`,
      [pro.site.id, second.id],
    ];
    for (const site of asked) {
      expect((await open(pro, { site })).answer, String(site)).toBe('404');
      expect(historyRead(), String(site)).toEqual([]);
    }
  });

  it('says there is no site where the account has none', async () => {
    expect((await open(bare)).text).toContain('There is no site to show a timeline of.');
  });
});

describe('/timeline, at one change', () => {
  const changeOf = async (p: Person) => {
    const { rows } = await h.db.query<{ id: string }>(
      `select c.id from public.changes c join public.sites s on s.id = c.site_id
        where s.account_id = $1`,
      [p.accountId],
    );
    return rows[0]!.id;
  };

  it('puts the link’s anchor on the day of the change it names', async () => {
    const change = await changeOf(pro);
    const { html } = await open(pro, { change });
    expect(html.split(`id="change-${change}"`)).toHaveLength(2);
  });

  it('opens as ever for a change it does not show', async () => {
    for (const change of [await changeOf(agency), 'x', ['a', 'b']]) {
      const { answer, html } = await open(pro, { change });
      expect(answer).toBe('rendered');
      expect(html).not.toContain('id="change-');
    }
  });
});

describe('/timeline on Free', () => {
  it('shows the Free state, and reads and shows no history', async () => {
    const { text } = await open(free);
    expect(text).toContain('The Free plan keeps no history.');
    expect(text).not.toMatch(/free change|free what changed|told\.example/);
    expect(historyRead()).toEqual([]);
  });
});

describe('"Check now" on /timeline', () => {
  it('is offered on Pro and Agency, also on a day not checked, and drawing it starts no look', async () => {
    const looks = async () =>
      (await h.db.query<{ n: number }>('select count(*)::int as n from public.looks')).rows[0]!.n;
    const before = await looks();
    for (const [p, query] of [
      [pro, {}],
      [pro, { site: second.id }],
      [agency, {}],
    ] as const) {
      expect((await open(p, query)).html).toMatch(/<button[^>]*>Check now<\/button>/);
    }
    expect(await looks()).toBe(before);
  });

  it('is not offered on Free, nor where there is no site', async () => {
    for (const p of [free, bare]) expect((await open(p)).text).not.toContain('Check now');
  });
});

describe('/timeline when a read fails', () => {
  it.each(['sites', ...HISTORY])(
    'throws to the error page when %s cannot be read',
    async (table) => {
      h.broken = table;
      await expect(open(pro)).rejects.toThrow(/42P01/);
    },
  );
});

describe('/timeline’s calls to the database', () => {
  // Each list is read until an empty page, so one with rows takes two calls.
  it.each([
    // The page's own two before the loader's: the seat and its account, which is the switcher's list too.
    // The site's full checks are one of the lists: one call here, where it has none.
    ['Pro', () => pro, 13, 15],
    ['Agency', () => agency, 13, 15],
    ['Free', () => free, 2, 4],
  ] as const)('on %s are as stated', async (plan, who, loader, page) => {
    const p = who();
    const log: Call[][] = [];
    await readTimeline(
      sessionOver(h.db, { id: p.id, email: p.email }, log),
      {
        tier: ({ Pro: 'pro', Agency: 'agency', Free: 'free' } as const)[plan],
        account: { id: p.accountId, timezone: 'UTC' },
      },
      undefined,
      new Date(),
    );
    await open(p);
    expect({ loader: log.length, page: h.log.length }).toEqual({ loader, page });
  });

  it('read on past the database’s row cap, so no list is cut off', async () => {
    const looks = [2, 26, 50].map(ago);
    for (const at of looks) {
      await h.db.query(
        `insert into public.looks (site_id, kind, day, started_at, finished_at, outcome)
         values ($1, 'manual_look', $2::timestamptz::date, $2, $2, 'unchanged')`,
        [second.id, at],
      );
    }
    const read = await readTimeline(
      postgrestOver(h.db, { as: { userId: pro.id }, maxRows: 1 }),
      { tier: 'pro', account: { id: pro.accountId, timezone: 'UTC' } },
      second.id,
      new Date(),
    );
    if (read.kind !== 'site') throw new Error(read.kind);
    expect(read.sites.map((s) => s.id)).toEqual([pro.site.id, second.id]);
    expect(read.input.looks.map((l) => l.started_at)).toEqual(looks);
  });

  it('selects no column it is not granted, and never a look’s body', async () => {
    await open(pro);
    const selects = h.log.flatMap((calls) =>
      (calls as Call[]).filter((c) => c[0] === 'select').map((c) => String(c[1])),
    );
    expect(selects.filter((s) => /\*|\bbody\b|destination_hash|idempotency_key/.test(s))).toEqual(
      [],
    );
  });
});

describe('/timeline’s crawler strip, from full checks (issue #782)', () => {
  const DAY_HOURS = 24;
  const checkOf = async (
    site: { id: string },
    hours: number,
    ua: string,
    over: Record<string, unknown> = {},
  ): Promise<string> => {
    const checkId = randomUUID();
    const at = ago(hours);
    await insertRow(h.db, 'checks', {
      ...ROWS.checks(checkId, site.id),
      queued_at: at,
      started_at: at,
      tested_at: at,
      finished_at: at,
      crawlers: [{ ua, verdict: 'disallowed_by_robots' }],
      ...over,
    });
    return checkId;
  };
  const read = async (p: Person, tier: 'pro' | 'agency' | 'free', site?: string) => {
    const log: Call[][] = [];
    const out = await readTimeline(
      sessionOver(h.db, { id: p.id, email: p.email }, log),
      { tier, account: { id: p.accountId, timezone: 'UTC' } },
      site,
      new Date(),
    );
    if (out.kind !== 'site') throw new Error(out.kind);
    const calls = log.filter((c) => c[0]![1] === 'checks');
    return { checks: out.input.checks!, calls };
  };
  let mine: { finished: string; partial: string };
  beforeAll(async () => {
    mine = {
      finished: await checkOf(pro.site, 3 * DAY_HOURS, 'MineBot'),
      partial: await checkOf(pro.site, 5 * DAY_HOURS, 'PartBot', { status: 'partial' }),
    };
    await checkOf(pro.site, 40 * DAY_HOURS, 'OldBot');
    await checkOf(pro.site, 2 * DAY_HOURS, 'FailedBot', {
      status: 'failed',
      failure_reason: 'site_unreachable',
      coverage: null,
      technical_seo: null,
      ai_readability: null,
      lineage_id: null,
    });
    await checkOf(second, 3 * DAY_HOURS, 'SecondBot');
    await checkOf(agency.site, 3 * DAY_HOURS, 'AgencyBot');
    await checkOf(free.site, 3 * DAY_HOURS, 'FreeBot');
  });
  // The rows hold what the strip reads and no more, which no other page could draw.
  afterAll(async () => void (await h.db.query('delete from public.checks')));

  it('shows the checks of the site alone that ended with results in the last 30 days', async () => {
    const { text } = await open(pro);
    expect(text).toContain('MineBot');
    expect(text).toContain('PartBot');
    expect(text).not.toMatch(/OldBot|FailedBot|SecondBot|AgencyBot|FreeBot/);
    const other = (await open(pro, { site: second.id })).text;
    expect(other).toContain('SecondBot');
    expect(other).not.toMatch(/MineBot|AgencyBot|has not been checked in the last/);
    // The second site has no look, so the grid's results are its audit's; the first has one.
    const fromAudits = 'Results from full audits; daily results start with the next daily look';
    expect(other).toContain(fromAudits);
    expect(other).not.toContain('There are no day-by-day results yet.');
    expect(text).not.toContain(fromAudits);
  });

  it('counts the same days over the grid and under the table', async () => {
    // Its oldest check that counts is five days old.
    const { text } = await open(pro);
    expect(text).toContain('The last 6 days, oldest on the left and today on the right.');
    expect(text).toContain('Showing 6 of 90 days.');
    const other = (await open(agency)).text;
    expect(other).toContain('The last 4 days, oldest on the left and today on the right.');
    expect(other).toContain('Showing 4 days. Agency keeps 12 months.');
  });

  it('reads them with one select of five columns, newest first', async () => {
    const { checks, calls } = await read(pro, 'pro');
    expect(checks.map((c) => c.id)).toEqual([mine.finished, mine.partial]);
    // The list is read until an empty page.
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call.filter((c) => c[0] === 'select')).toEqual([
        ['select', 'id, site_id, status, finished_at, crawlers'],
      ]);
    }
  });

  it('gives no other account’s checks, and reads none on Free', async () => {
    expect((await read(agency, 'agency')).checks.map((c) => c.site_id)).toEqual([agency.site.id]);
    expect(await read(free, 'free')).toEqual({ checks: [], calls: [] });
    const { text } = await open(free);
    expect(text).not.toContain('FreeBot');
    expect(historyRead()).toEqual([]);
  });
});

describe('/changes beside it', () => {
  const page = ChangesPage as unknown as Page;

  it('leads to the timeline of the same site where the switch is on for the reader', async () => {
    expect((await open(pro, {}, { page })).answer).toBe('NEXT_REDIRECT;/timeline');
    expect((await open(pro, { site: second.id, kind: 'opened' }, { page })).answer).toBe(
      `NEXT_REDIRECT;/timeline?site=${second.id}`,
    );
    expect((await open(pro, { site: 'a&b=//x' }, { page })).answer).toBe(
      'NEXT_REDIRECT;/timeline?site=a%26b%3D%2F%2Fx',
    );
    expect((await open(pro, { site: second.id, change: 'c&1' }, { page })).answer).toBe(
      `NEXT_REDIRECT;/timeline?site=${second.id}&change=c%261#change-c%261`,
    );
    expect(historyRead()).toEqual([]);
  });

  it('is the Changes log where it is off, and for a reader preview does not list', async () => {
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', agency.id);
    for (const ui of ['', 'preview'] as const) {
      const { answer, text } = await open(pro, {}, { page, ui });
      expect(answer, ui).toBe('rendered');
      expect(text, ui).not.toContain('Day by day');
    }
  });
});
