/**
 * GET /api/sites/[id]/fixes-prompt (issue #683). Run on PGlite with every migration applied: the
 * session client is the PostgREST stand-in as the signed-in user (row security applies), the service
 * role is the stand-in without one. The text is compared with one joined here from the stored rows,
 * and is asked for at the address the site page's own button fetches.
 */
import type { PGlite } from '@electric-sql/pglite';
import { buildCheck } from '@crawlmouse/engine/v2/pipeline';
import type { BatchResult, CrawlPage, Fix } from '@crawlmouse/types/v2';
import type { ReactElement } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordedBuild } from '../../../../../../../packages/engine/fixtures/v2/build/recorded';
import { applyAllMigrations, freshDb } from '../../../../../__tests__/helpers/pglite-migrations';
import type { Call } from '../../../../../__tests__/helpers/postgrest-pglite';

const h = vi.hoisted(() => ({
  db: null as unknown,
  user: null as { id: string; email: string } | null,
  /** The clients made, in order. */
  made: [] as string[],
  /** The service role's requests. */
  admin: [] as unknown[][],
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('@/lib/supabase/server', async () => {
  const { sessionOver } = await import('@/lib/v2/account/sites-test-support');
  return {
    supabaseServer: async () => {
      h.made.push('supabaseServer');
      return sessionOver(h.db as PGlite, h.user);
    },
  };
});
vi.mock('@/lib/supabase/admin', async () => {
  const { adminOver } = await import('@/lib/v2/account/sites-test-support');
  return {
    supabaseAdmin: () => {
      h.made.push('supabaseAdmin');
      return adminOver(h.db as PGlite, h.admin as Call[][]);
    },
  };
});

import SitePage from '@/app/sites/[id]/page';
import {
  addSeat,
  keptSite,
  makePaid,
  person,
  type Person,
} from '@/lib/v2/account/sites-test-support';
import { pageVantage, persistBuiltCheck } from '@/lib/v2/pipeline/persist';
import { pglitePersistDb, seedRunningCheck } from '@/lib/v2/pipeline/test-support/pglite';
import { packetPrompt } from '@/lib/v2/view/segment/fixes';
import { GET } from './route';

/** The live fixes the site is brought to: a page of 50 and one of 10. */
const TOTAL = 60;
const NOT_FOUND = [404, { code: 'not_found' }];

/** The account on Pro, and the same database with it still on Free. */
let paid: PGlite;
let free: PGlite;
let owner: Person;
let stranger: Person;
let developer: Person;
let kept: string;
let unchecked: string;
let removed: string;
let theirs: string;

/** The recorded site and its first check, as a finished check leaves them. */
async function checkedSite(db: PGlite, accountId: string): Promise<string> {
  const input = recordedBuild();
  await seedRunningCheck(db, { ...input.site, account_id: accountId }, input.check);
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
  return input.site.id;
}

beforeAll(async () => {
  free = await freshDb();
  await applyAllMigrations(free);
  owner = await person(free, 'owner');
  stranger = await person(free, 'stranger');
  developer = await person(free, 'developer');
  kept = await checkedSite(free, owner.accountId);
  unchecked = (await keptSite(free, owner.accountId)).id;
  removed = (await keptSite(free, owner.accountId, { removed_at: new Date().toISOString() })).id;
  theirs = (await keptSite(free, stranger.accountId)).id;
  paid = (await free.clone()) as PGlite;
  await makePaid(paid, owner.accountId, 'pro');
  await makePaid(paid, stranger.accountId, 'pro');
}, 300_000);

afterAll(async () => {
  await free?.close();
  await paid?.close();
});

beforeEach(() => {
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  h.db = paid;
  h.user = owner;
  h.made.length = 0;
  h.admin.length = 0;
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const get = async (id: string, query = '') => {
  const res = await GET(
    new Request(`https://crawlmouse.com/api/sites/${id}/fixes-prompt${query}`),
    { params: Promise.resolve({ id }) },
  );
  return [res.status, await res.json()] as [number, { prompt?: string }];
};

/** The site page's button, opened at `search`; null where it shows none. */
async function buttonOf(id: string, search: Record<string, string> = {}) {
  const page = (await SitePage({
    params: Promise.resolve({ id }),
    searchParams: Promise.resolve(search),
  })) as ReactElement<{
    children: ReactElement<{
      children: ReactElement<{
        data: { fixes?: { copyAll: { label: string; href: string } | null } };
      }>;
    }>;
  }>;
  return page.props.children.props.children.props.data.fixes?.copyAll ?? null;
}

/** What the route answers at the address the button fetches. */
const pressed = (id: string, button: { href: string } | null) => {
  const { pathname, search } = new URL(button!.href, 'https://crawlmouse.com');
  expect(pathname).toBe(`/api/sites/${id}/fixes-prompt`);
  return get(id, search);
};

/** The text joined from the stored rows ranked `from` to `to`, by the fix's number. */
async function joined(db: PGlite, from: number, to: number) {
  const { rows } = await db.query<{ title: string; packet: NonNullable<Fix['packet']> }>(
    `select title, packet from public.site_fixes
      where site_id = $1 and packet is not null and rank between $2 and $3
        and status in ('open', 'reopened', 'unable_to_verify')
      order by number`,
    [kept, from, to],
  );
  return {
    count: rows.length,
    text: rows.map((r) => packetPrompt(r, r.packet)).join('\n\n---\n\n'),
  };
}

describe('GET /api/sites/[id]/fixes-prompt', () => {
  it('returns every packet still to do, at the address the site page’s button fetches', async () => {
    const stored = await joined(paid, 1, 50);
    expect(stored.count).toBeGreaterThan(1);
    const button = await buttonOf(kept);
    expect(button!.label).toBe('Copy all as one prompt');
    expect(await pressed(kept, button)).toEqual([200, { prompt: stored.text }]);
    expect(await get(kept)).toEqual([200, { prompt: stored.text }]);
  });

  describe('for a site with more than one page of fixes', () => {
    let many: PGlite;
    beforeAll(async () => {
      many = (await paid.clone()) as PGlite;
      await many.query(
        `with own as (select count(*)::int as n from public.site_fixes
                       where site_id = $1 and rank is not null),
              model as (select * from public.site_fixes
                         where site_id = $1 and packet is not null and status = 'open'
                         order by rank limit 1)
         insert into public.site_fixes
         select (jsonb_populate_record(null::public.site_fixes, to_jsonb(model) || jsonb_build_object(
                  'id', gen_random_uuid(), 'fingerprint', substr(md5('grown ' || i), 1, 16),
                  'title', 'Grown fix ' || i, 'number', 20000 - i, 'rank', i))).*
           from model, own, generate_series(own.n + 1, $2::int) as i`,
        [kept, TOTAL],
      );
      // One of the second page waits for its re-check, so it is not still to do.
      await many.query(
        `insert into public.fix_events (fix_id, at, kind, by_seat_id)
         select id, now(), 'marked_done', $2 from public.site_fixes where site_id = $1 and rank = 55`,
        [kept, owner.seatId],
      );
      await many.query(
        `update public.site_fixes set status = 'marked_done' where site_id = $1 and rank = 55`,
        [kept],
      );
    });
    afterAll(async () => {
      await many?.close();
    });
    beforeEach(() => {
      h.db = many;
    });

    it('returns the fixes of the page the table shows, which the button names, and no other page’s', async () => {
      const first = await joined(many, 1, 50);
      const second = await joined(many, 51, 60);
      expect(second.count).toBe(9);
      expect(first.text).not.toBe(second.text);
      for (const [search, page, stored] of [
        [{}, 1, first],
        [{ fixes: 'all' }, 1, first],
        [{ fixes: 'all', page: '2' }, 2, second],
        // The folded table shows the first page whatever page is named, and so does one past the last.
        [{ page: '2' }, 1, first],
        [{ fixes: 'all', page: '3' }, 1, first],
      ] as const) {
        const said = JSON.stringify(search);
        const button = await buttonOf(kept, search);
        expect(button, said).toEqual({
          label: `Copy ${stored.count} of 60 as one prompt`,
          href: `/api/sites/${kept}/fixes-prompt?page=${page}`,
        });
        expect(await pressed(kept, button), said).toEqual([200, { prompt: stored.text }]);
      }
      const [, { prompt }] = await get(kept, '?page=2');
      expect(prompt).toContain('Grown fix 60');
      expect(prompt).not.toContain('Grown fix 55');
      expect(prompt).not.toContain('Grown fix 50');
    });

    it('returns the first page for no page, one past the last, and a value that is no page number', async () => {
      const first = await joined(many, 1, 50);
      for (const query of ['', '?page=3', '?page=0', '?page=-1', '?page=two', '?page=2&page=2'])
        expect(await get(kept, query), query).toEqual([200, { prompt: first.text }]);
    });
  });

  it('404 with V2_CHECKS_PUBLIC unset, before anything else runs', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    expect(await get(kept)).toEqual(NOT_FOUND);
    expect(h.made).toEqual([]);
  });

  it('401 auth_required signed out, with no service-role client', async () => {
    h.user = null;
    expect(await get(kept)).toEqual([401, { code: 'auth_required' }]);
    expect(h.made).toEqual(['supabaseServer']);
  });

  it('the same 404 for another account’s site, a removed site, no such site and a malformed id, with no service-role client', async () => {
    for (const id of [theirs, removed, '6f1c2a8e-0000-4000-8000-000000000000', 'not-an-id']) {
      h.made.length = 0;
      expect(await get(id), id).toEqual(NOT_FOUND);
      expect(h.made, id).toEqual(['supabaseServer']);
    }
  });

  it('a developer seat reads the site it covers; scoped to another site it gets the 404', async () => {
    const [, asOwner] = await get(kept);
    for (const [covers, answer] of [
      [kept, [200, asOwner]],
      [unchecked, NOT_FOUND],
    ] as const) {
      const copy = (await paid.clone()) as PGlite;
      try {
        await addSeat(copy, owner.accountId, developer, 'developer', [covers]);
        h.db = copy;
        h.user = developer;
        h.made.length = 0;
        expect(await get(kept)).toEqual(answer);
        if (covers !== kept) expect(h.made).toEqual(['supabaseServer']);
      } finally {
        h.db = paid;
        await copy.close();
      }
    }
  });

  it('402 packets on a plan that does not open every packet, with no service-role client', async () => {
    h.db = free;
    expect(await get(kept)).toEqual([402, { code: 'upgrade_required', gate: 'packets' }]);
    expect(h.made).toEqual(['supabaseServer']);
    expect(await buttonOf(kept)).toBeNull();
  });

  it('404 no_packet for a site with no result yet, where the page shows no button', async () => {
    expect(await get(unchecked)).toEqual([404, { code: 'no_packet' }]);
    expect(await buttonOf(unchecked)).toBeNull();
  });

  it('404 no_packet, and no button, where no fix still to do has a packet', async () => {
    const TODO = `status in ('open', 'reopened', 'unable_to_verify')`;
    for (const change of [
      `update public.site_fixes set packet = null where site_id = $1 and ${TODO}`,
      `update public.site_fixes set status = 'marked_done' where site_id = $1 and ${TODO}`,
    ]) {
      const copy = (await paid.clone()) as PGlite;
      try {
        await copy.query(change, [kept]);
        h.db = copy;
        expect(await get(kept), change).toEqual([404, { code: 'no_packet' }]);
        expect(await buttonOf(kept), change).toBeNull();
      } finally {
        h.db = paid;
        await copy.close();
      }
    }
  });

  it('reads with the service role only tables the site page reads with it', async () => {
    const tables = () => new Set((h.admin as Call[][]).map((r) => String(r[0]![1])));
    await get(kept);
    const route = tables();
    h.admin.length = 0;
    await buttonOf(kept);
    const page = tables();
    expect(route.has('site_fixes')).toBe(true);
    expect([...route].filter((t) => !page.has(t))).toEqual([]);
  });
});
