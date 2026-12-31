/**
 * Issue #696: /timeline/watched-pages, the page's own export on PGlite with every migration applied.
 * The session is the caller's, so row security and column grants decide its reads.
 */
import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { JSDOM } from 'jsdom';
import { randomUUID } from 'node:crypto';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { applyAllMigrations, freshDb } from '../../../__tests__/helpers/pglite-migrations';
import type { Call } from '../../../__tests__/helpers/postgrest-pglite';
import { insertRow, prepareMeasurement, ROWS } from '../../../__tests__/helpers/v2-check-tables';
import {
  addSeat,
  adminOver,
  keptSite,
  makePaid,
  person,
  sessionOver,
  type Person,
} from '../../../lib/v2/account/sites-test-support';

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  chosen: undefined as string | undefined,
  log: [] as unknown[][],
  /** A table whose reads fail. */
  broken: null as string | null,
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (h.chosen ? { value: h.chosen } : undefined) }),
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
  usePathname: () => '/timeline/watched-pages',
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

import WatchedPagesPage from './page';

interface Owner extends Person {
  site: { id: string; host: string };
}
let pro: Owner;
let agency: Owner;
let free: Owner;
let bare: Person;
let developer: Person;
let second: { id: string; host: string };
let removed: { id: string; host: string };

const watch = (o: Owner, path: string, site = o.site) =>
  h.db.query(
    `insert into public.watched_pages (site_id, account_id, url, path) values ($1, $2, $3, $4)`,
    [site.id, o.accountId, `https://${site.host}${path}`, path],
  );

beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
  const owner = async (tag: string): Promise<Owner> => {
    const p = await person(h.db, tag);
    return { ...p, site: await keptSite(h.db, p.accountId) };
  };
  pro = await owner('pro');
  await makePaid(h.db, pro.accountId, 'pro');
  second = await keptSite(h.db, pro.accountId);
  removed = await keptSite(h.db, pro.accountId, {
    removed_at: new Date(Date.now() - 3_600_000).toISOString(),
  });
  agency = await owner('agency');
  await makePaid(h.db, agency.accountId, 'agency');
  free = await owner('free');
  bare = await person(h.db, 'bare');
  developer = await person(h.db, 'dev');
  await addSeat(h.db, agency.accountId, developer, 'developer', [agency.site.id]);
  await watch(pro, '/pro-page');
  await watch(agency, '/agency-page');
  await watch(free, '/free-page');
}, 300_000);
afterAll(async () => {
  await h.db?.close();
});
afterEach(() => {
  vi.unstubAllEnvs();
  h.user = null;
  h.chosen = undefined;
  h.broken = null;
});

type Page = (props: {
  searchParams: Promise<Record<string, string | string[]>>;
}) => Promise<ReactElement>;

/** What the page answers `p`: its main content, or where it sends them, or 404. */
async function open(
  p: Person | null,
  query: Record<string, string | string[]> = {},
  env: { checks?: string; ui?: string } = {},
): Promise<{ answer: string; main: Element | null; text: string }> {
  vi.stubEnv('V2_CHECKS_PUBLIC', env.checks ?? '1');
  vi.stubEnv('V2_MONITORING_UI', env.ui ?? '1');
  h.user = p && { id: p.id, email: p.email };
  h.log = [];
  try {
    const html = renderToStaticMarkup(
      await (WatchedPagesPage as Page)({ searchParams: Promise.resolve(query) }),
    );
    const main = new JSDOM(html).window.document.querySelector('main')!;
    return { answer: 'rendered', main, text: main.textContent ?? '' };
  } catch (e) {
    const { digest } = e as { digest?: string };
    if (!digest) throw e;
    return { answer: digest, main: null, text: '' };
  }
}
const pagesRead = () =>
  h.log.filter((calls) => (calls as Call[])[0]![1] === 'watched_pages').length;

describe('/timeline/watched-pages, who may open it', () => {
  it('sends a signed-out caller to sign in, and reads nothing', async () => {
    expect((await open(null)).answer).toMatch(/^NEXT_REDIRECT;\/login.*watched-pages/);
    expect(h.log).toEqual([]);
  });

  it('is a 404 with the switch off, with the public checks off, and unlisted at preview', async () => {
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', agency.id);
    for (const env of [{ ui: '' }, { checks: '' }, { ui: 'preview' }]) {
      expect((await open(pro, {}, env)).answer, JSON.stringify(env)).toBe('404');
      expect(pagesRead()).toBe(0);
    }
    expect((await open(agency, {}, { ui: 'preview' })).answer).toBe('rendered');
  });
});

describe('/timeline/watched-pages, which site', () => {
  it('is the one named, or the account’s first, with its own pages and the way back', async () => {
    const first = await open(pro);
    expect(first.text).toContain(pro.site.host);
    expect(first.text).toContain('/pro-page');
    expect(first.text).not.toMatch(/agency-page|free-page/);
    expect(first.main!.querySelector(`a[href="/timeline?site=${pro.site.id}"]`)).not.toBeNull();
    const named = await open(pro, { site: second.id });
    expect(named.text).toContain(second.host);
    expect(named.text).not.toContain('/pro-page');
  });

  it('is a 404 for a site of another account, a removed one and a malformed id, and reads no pages', async () => {
    for (const site of [
      agency.site.id,
      removed.id,
      randomUUID(),
      'not-an-id',
      '',
      [pro.site.id, second.id],
    ]) {
      expect((await open(pro, { site })).answer, String(site)).toBe('404');
      expect(pagesRead(), String(site)).toBe(0);
    }
  });

  it('is the Timeline, which says so, where the account has no site', async () => {
    expect((await open(bare)).answer).toBe('NEXT_REDIRECT;/timeline');
  });
});

describe('/timeline/watched-pages, what each reader is offered', () => {
  const buttons = (main: Element | null) =>
    [...main!.querySelectorAll('button')].map((b) => b.textContent);

  it('the owner on Pro and Agency: add and remove', async () => {
    for (const p of [pro, agency]) {
      expect(buttons((await open(p)).main)).toEqual(['Add page', 'Remove']);
    }
  });

  it('the owner on Free: remove, and why there is no form', async () => {
    const { main, text } = await open(free);
    expect(buttons(main)).toEqual(['Remove']);
    expect(text).toContain('The Free plan does not watch pages.');
    expect(text).not.toContain('read every day');
  });

  it('a developer: the pages, and neither', async () => {
    h.chosen = agency.accountId;
    const { main, text } = await open(developer);
    expect(text).toContain('/agency-page');
    expect(buttons(main)).toEqual([]);
    expect(text).toContain('Only the account’s owner can add or remove pages.');
  });
});

describe('/timeline/watched-pages, a page that answers 404 (issue #808)', () => {
  const WARNING = 'This page answered 404 when we tried it. Check the address.';
  const path = '/gone-page';
  const read = (status: number) =>
    h.db.query(
      `update public.watched_pages set last_status = $2::int, last_checked_at = now(),
         last_state = jsonb_build_object('status', $2::int, 'words', null, 'crawlers', '{}'::jsonb)
       where path = $1`,
      [path, status],
    );
  const rowOf = (main: Element | null) =>
    [...main!.querySelectorAll('tbody tr')].find((r) => r.textContent!.includes(path))!
      .textContent!;
  /** A look's change of the page on this site. */
  const changed = async (site: { id: string }, before: string, after: string) => {
    const look = randomUUID();
    await h.db.query(
      `insert into public.looks (id, site_id, kind, day, started_at, finished_at, outcome)
       values ($1, $2, 'manual_look', now()::date, now(), now(), 'changed')`,
      [look, site.id],
    );
    await h.db.query(
      `insert into public.changes (site_id, look_id, detected_at, kind, subject, summary, "where",
         pages_affected, grade_deltas, before, after)
       values ($1, $2, now(), 'changed', 'page_state', 's', $3, 1, '[]', $4, $5)`,
      [site.id, look, path, JSON.stringify([before]), JSON.stringify([after])],
    );
  };
  beforeAll(async () => {
    await prepareMeasurement(h.db);
    await watch(pro, path, second);
  });

  it('has the warning beside it where it never worked, and none before it is read', async () => {
    const before = rowOf((await open(pro, { site: second.id })).main);
    expect(before).not.toContain(WARNING);
    expect(before.match(/Not checked/g)).toHaveLength(3);
    await read(404);
    const row = rowOf((await open(pro, { site: second.id })).main);
    expect(row).toContain('Answered 404');
    expect(row).toContain(WARNING);
    expect(row).toContain('No change seen');
    // The viewer, the sites and the pages, then what is known of the one page.
    expect(h.log.map((c) => (c as Call[])[0]![1]).slice(5)).toEqual(['changes', 'checks']);
  });

  it('keeps it where a full audit was answered at the other spelling alone', async () => {
    const audit = async (final: string) => {
      const id = randomUUID();
      await insertRow(h.db, 'checks', ROWS.checks(id, second.id));
      await insertRow(h.db, 'page_results', {
        ...ROWS.page_results(id, `https://${second.host}${path}`),
        final_url: `https://${second.host}${final}`,
      });
      return id;
    };
    const other = await audit(`${path}/`);
    expect(rowOf((await open(pro, { site: second.id })).main)).toContain(WARNING);
    const same = await audit(path);
    expect(rowOf((await open(pro, { site: second.id })).main)).not.toContain(WARNING);
    await h.db.query('delete from public.checks where id = any($1)', [[other, same]]);
  });

  it('has none where it answered 200 before', async () => {
    // A change of the same page on another site says nothing of this one.
    await changed(pro.site, 'status 200', 'status 404');
    expect(rowOf((await open(pro, { site: second.id })).main)).toContain(WARNING);
    await changed(second, 'status 200', 'status 404');
    const row = rowOf((await open(pro, { site: second.id })).main);
    expect(row).toContain('Answered 404');
    expect(row).not.toContain('Check the address');
  });
});

describe('/timeline/watched-pages and the database', () => {
  it.each(['sites', 'watched_pages'])(
    'throws to the error page when %s cannot be read, and draws no empty list',
    async (table) => {
      h.broken = table;
      await expect(open(pro)).rejects.toThrow(/42P01/);
    },
  );

  it('makes 5 calls: 2 for the viewer, 2 for the sites and 1 for the pages', async () => {
    await open(pro);
    expect(h.log).toHaveLength(5);
    expect(pagesRead()).toBe(1);
    const selects = h.log.flatMap((calls) =>
      (calls as Call[]).filter((c) => c[0] === 'select').map((c) => String(c[1])),
    );
    expect(selects.filter((s) => /\*|last_content_hash|created_by/.test(s))).toEqual([]);
  });
});
