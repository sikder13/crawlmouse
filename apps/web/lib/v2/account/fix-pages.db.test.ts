/**
 * The requests an account page sends for a site of 3,112 fixes, the size of the site issue #572
 * names. Run on PGlite with every migration applied, through `readAccount` and `withSitePackets` as
 * the pages call them, the production reader over the PostgREST stand-in logging each request.
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { buildCheck } from '@crawlmouse/engine/v2/pipeline';
import type { BatchResult, CrawlPage } from '@crawlmouse/types/v2';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordedBuild } from '../../../../../packages/engine/fixtures/v2/build/recorded';
import { applyAllMigrations, freshDb } from '../../../__tests__/helpers/pglite-migrations';
import { postgrestOver, type Call } from '../../../__tests__/helpers/postgrest-pglite';
import { personalAccount, signUp } from '../../../__tests__/helpers/v2-check-tables';

const h = vi.hoisted(() => ({ db: null as unknown, log: [] as unknown[][] }));

vi.mock('server-only', () => ({}));
vi.mock('../../supabase/admin', () => ({
  supabaseAdmin: () => postgrestOver(h.db as PGlite, { log: h.log as Call[][] }),
}));

import { loadCheck } from '../pipeline/load';
import { pageVantage, persistBuiltCheck } from '../pipeline/persist';
import {
  pgliteCheckReader,
  pglitePersistDb,
  seedRunningCheck,
} from '../pipeline/test-support/pglite';
import { dashboardView } from '../view/dashboard';
import { fixView } from '../view/fix';
import { siteView } from '../view/site';
import { readAccount, withEveryFix, withSitePackets } from './pages';
import { makePaid } from './sites-test-support';

const TOTAL = 3_112;
const NOW = new Date(Date.now() + 60_000);
let db: PGlite;
let owner: { userId: string; accountId: string; seatId: string };
let siteId: string;
let checkId: string;

afterAll(async () => {
  await db?.close();
});

beforeAll(async () => {
  db = await freshDb();
  h.db = db;
  await applyAllMigrations(db);
  const userId = await signUp(db, `owner-${randomUUID()}@example.com`);
  owner = { userId, ...(await personalAccount(db, userId)) };
  const input = recordedBuild();
  siteId = input.site.id;
  checkId = input.check.id;
  await seedRunningCheck(db, { ...input.site, account_id: owner.accountId }, input.check);
  const crawled = (input.batches as BatchResult[]).flatMap((b): CrawlPage[] =>
    b.kind === 'crawl' ? b.pages : [],
  );
  await persistBuiltCheck(pglitePersistDb(db), {
    built: buildCheck(input),
    vantage: pageVantage(crawled),
    map_path: null,
    read: [],
  });
  await makePaid(db, owner.accountId, 'pro');
  // The site's fixes brought to TOTAL, each with the row the first audit writes when it opens one.
  await db.query(
    `with own as (select count(*)::int as n from public.site_fixes where site_id = $1),
          model as (select * from public.site_fixes
                     where site_id = $1 and packet is not null and status = 'open'
                     order by rank limit 1)
     insert into public.site_fixes
     select (jsonb_populate_record(null::public.site_fixes, to_jsonb(model) || jsonb_build_object(
              'id', gen_random_uuid(), 'fingerprint', substr(md5('grown ' || i), 1, 16),
              'number', 10000 + i, 'rank', i))).*
       from model, own, generate_series(own.n + 1, $2::int) as i`,
    [siteId, TOTAL],
  );
  await db.query(
    `with model as (select * from public.changes
                     where site_id = $1 and kind = 'opened' and fix_id is not null limit 1)
     insert into public.changes
     select (jsonb_populate_record(null::public.changes, to_jsonb(model) || jsonb_build_object(
              'id', gen_random_uuid(), 'fix_id', f.id))).*
       from model, public.site_fixes f where f.site_id = $1 and f.number > 10000`,
    [siteId],
  );
}, 300_000);

beforeEach(() => {
  h.log.length = 0;
});

const tables = () => (h.log as Call[][]).map((r) => String(r[0]![1]));
const forFixes = () => tables().filter((t) => t === 'site_fixes' || t === 'fix_events');
const read = (asked?: { page: number }) =>
  readAccount(
    postgrestOver(db, { as: { userId: owner.userId }, log: h.log as Call[][] }),
    owner.accountId,
    owner.seatId,
    NOW,
    asked,
  );

describe('a site of 3,112 fixes', () => {
  it('is what the test seeded: every fix live, ranked 1 to 3,112', async () => {
    const { rows } = await db.query<{ n: number; top: number; ranks: number }>(
      `select count(*)::int as n, max(rank) as top, count(distinct rank)::int as ranks
         from public.site_fixes where site_id = $1 and rank is not null`,
      [siteId],
    );
    expect(rows[0]).toEqual({ n: TOTAL, top: TOTAL, ranks: TOTAL });
  });

  it('the dashboard sends fewer than 10 requests for fixes and history', async () => {
    const { d, viewer } = await read();
    expect(forFixes().length).toBeGreaterThan(0);
    expect(forFixes().length).toBeLessThan(10);
    expect(d.fixes).toHaveLength(50);
    expect(dashboardView(d, viewer).sites.rows[0]!.sinceLabel).toBe('first audit · 3,112 fixes');
  });

  it('the site page does too, its packets included, on any page of the fixes', async () => {
    for (const page of [1, 2, 63]) {
      h.log.length = 0;
      const account = await read({ page });
      const d = await withSitePackets(account, siteId, page);
      expect(forFixes().length, `page ${page}`).toBeLessThan(10);
      const { fixes } = siteView(d, account.viewer, siteId, undefined, {
        allFixes: true,
        fixPage: page,
      });
      const from = (page - 1) * 50 + 1;
      expect(fixes.rows[0]!.place).toBe(from);
      expect(fixes.rows).toHaveLength(Math.min(50, TOTAL - from + 1));
      // The page's own packets are the ones copied, and the button says how many of how many.
      const packets = d.fixes.filter((f) => f.packet !== null);
      expect(packets.length).toBeGreaterThan(0);
      expect(packets.every((f) => f.rank! >= from && f.rank! < from + 50)).toBe(true);
      expect(fixes.copyAll!.label).toBe(`Copy ${packets.length} of 3,112 as one prompt`);
    }
  });

  it('the before-and-after page reads every fix of its client, with the history of those acted on', async () => {
    const { d } = await read();
    expect(d.fixes).toHaveLength(50);
    const { rows } = await db.query<{ id: string }>(
      `select id from public.site_fixes where site_id = $1 and rank = 3000`,
      [siteId],
    );
    const fixId = rows[0]!.id;
    await db.query(
      `insert into public.fix_events (fix_id, at, kind, by_seat_id, check_id)
       values ($1, now(), 'unable_to_verify', null, $2)`,
      [fixId, checkId],
    );
    await db.query(`update public.site_fixes set status = 'unable_to_verify' where id = $1`, [
      fixId,
    ]);
    try {
      const whole = await withEveryFix(d, siteId);
      expect(new Set(whole.fixes.map((f) => f.id)).size).toBe(TOTAL);
      expect(whole.fixes).toHaveLength(TOTAL);
      expect(whole.fix_events.map((e) => e.fix_id)).toEqual([fixId]);
      expect(whole.fixesLeftOut).toEqual({});
      // Read whole already, or not a site these records hold: nothing more is asked for.
      h.log.length = 0;
      expect(await withEveryFix(whole, siteId)).toBe(whole);
      expect(await withEveryFix(d, randomUUID())).toBe(d);
      expect(h.log).toHaveLength(0);
    } finally {
      await db.query(`delete from public.fix_events where fix_id = $1`, [fixId]);
      await db.query(`update public.site_fixes set status = 'open' where id = $1`, [fixId]);
    }
  });

  it('opening one fix, far past the first page, still shows its history', async () => {
    const { rows } = await db.query<{ id: string }>(
      `select id from public.site_fixes where site_id = $1 and rank = 2000`,
      [siteId],
    );
    const fixId = rows[0]!.id;
    // What the fix page reads and draws (app/audit/[id]/_lib/ReadyPage.tsx).
    const opened = async () => {
      const d = await loadCheck(pgliteCheckReader(db), checkId, 'none');
      const view = fixView(d, checkId, fixId, { plan: 'pro' });
      if (view.kind !== 'open') throw new Error('a paid plan does not open the fix');
      return {
        kinds: d.fix_events.filter((e) => e.fix_id === fixId).map((e) => e.kind),
        line: view.shipped?.state?.line ?? null,
      };
    };
    expect(await opened()).toEqual({ kinds: [], line: null });
    await db.query(
      `insert into public.fix_events (fix_id, at, kind, by_seat_id, check_id)
       values ($1, now() - interval '1 hour', 'marked_done', $2, null),
              ($1, now(), 'reopened', null, $3)`,
      [fixId, owner.seatId, checkId],
    );
    await db.query(`update public.site_fixes set status = 'reopened' where id = $1`, [fixId]);
    const after = await opened();
    expect([...after.kinds].sort()).toEqual(['marked_done', 'reopened']);
    // The line's date is the reopening event's: without the history there is no line.
    expect(after.line).toMatch(/^Still open: the re-check of .+ found it again\.$/);
    // The page of the table that lists the fix reads its history with it, and no other fix's.
    h.log.length = 0;
    const { d } = await read({ page: 40 });
    expect(d.fixes).toHaveLength(100);
    expect(new Set(d.fix_events.map((e) => e.fix_id))).toEqual(new Set([fixId]));
    expect(forFixes().length).toBeLessThan(10);
  });
});
