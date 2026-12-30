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

describe('/timeline/watched-pages and the database', () => {
  it.each(['sites', 'watched_pages'])(
    'throws to the error page when %s cannot be read, and draws no empty list',
    async (table) => {
      h.broken = table;
      await expect(open(pro)).rejects.toThrow(/42P01/);
    },
  );

  it('makes 6 calls: 3 for the viewer, 2 for the sites and 1 for the pages', async () => {
    await open(pro);
    expect(h.log).toHaveLength(6);
    expect(pagesRead()).toBe(1);
    const selects = h.log.flatMap((calls) =>
      (calls as Call[]).filter((c) => c[0] === 'select').map((c) => String(c[1])),
    );
    expect(selects.filter((s) => /\*|last_content_hash|created_by/.test(s))).toEqual([]);
  });
});
