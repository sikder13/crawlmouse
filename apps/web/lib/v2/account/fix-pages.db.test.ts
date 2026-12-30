/**
 * The requests an account page sends for a site of 3,112 fixes, the size of the site issue #572
 * names. Run on PGlite with every migration applied, through `readAccount` and `sitePacketed` as the
 * pages call them, the production reader over the PostgREST stand-in logging each request.
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { buildCheck } from '@crawlmouse/engine/v2/pipeline';
import type { BatchResult, CrawlPage } from '@crawlmouse/types/v2';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BeforeAfterScreen } from '../../../components/v2/screens/agency/BeforeAfterScreen';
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
import {
  clientBeforeAfterView,
  type BeforeAfterPageView,
  type BeforeAfterView,
} from '../view/client-before-after';
import { dashboardView } from '../view/dashboard';
import { fixView } from '../view/fix';
import { siteView } from '../view/site';
import { fixesBefore, type OpenState } from '../fix-page';
import { eventsOfFixes, fixesWithoutPackets } from './fix-rows';
import { readAccount, sitePacketed, withComparedFixes, withSitePackets } from './pages';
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
    { ...asked, userId: owner.userId },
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

  it('the site page does too, on any page of the fixes, and none of them asks for a packet', async () => {
    for (const page of [1, 2, 63]) {
      h.log.length = 0;
      const account = await read({ page });
      const packeted = await sitePacketed(account, siteId, page);
      expect(forFixes().length, `page ${page}`).toBeLessThan(10);
      const asked = (h.log as Call[][])
        .filter((r) => r[0]![1] === 'site_fixes')
        .map((r) => String(r.find(([m]) => m === 'select')![1]).split(', '));
      expect(asked.at(-1), `page ${page}`).toEqual(['id']);
      for (const columns of asked) {
        expect(columns).not.toContain('packet');
        expect(columns).not.toContain('*');
      }
      const options = { allFixes: true, fixPage: page };
      const view = siteView(account.d, account.viewer, siteId, undefined, { ...options, packeted });
      const { fixes } = view;
      // With the packets read, as the route reads them, the page would say the same throughout.
      const d = await withSitePackets(account, siteId, page);
      expect(view).toEqual(siteView(d, account.viewer, siteId, undefined, options));
      const from = (page - 1) * 50 + 1;
      expect(fixes.rows[0]!.place).toBe(from);
      expect(fixes.rows).toHaveLength(Math.min(50, TOTAL - from + 1));
      // The page's own packets are the ones copied, and the button says how many of how many.
      const packets = d.fixes.filter((f) => f.packet !== null);
      expect(packets.length).toBeGreaterThan(0);
      expect(packets.every((f) => f.rank! >= from && f.rank! < from + 50)).toBe(true);
      expect([...packeted].sort()).toEqual(packets.map((f) => f.id).sort());
      expect(fixes.copyAll).toEqual({
        label: `Copy ${packets.length} of 3,112 as one prompt`,
        href: `/api/sites/${siteId}/fixes-prompt?page=${page}`,
      });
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

// Last: the check and events it writes stay (`fix_events` is append-only).
describe('the before-and-after page of a client with 3,112 fixes', () => {
  /** What the second check did: verified FIXED of them (past one page) and first found FOUND. */
  const [FIXED, FOUND] = [60, 30];
  const OPEN = TOTAL - FIXED;
  const second = randomUUID();

  beforeAll(async () => {
    // Every column but the generated ones, which the database fills.
    const { rows: columns } = await db.query<{ name: string }>(
      `select quote_ident(column_name) as name from information_schema.columns
        where table_schema = 'public' and table_name = 'checks' and is_generated = 'NEVER'`,
    );
    const names = columns.map((c) => c.name);
    await db.query(
      `insert into public.checks (${names.join(', ')})
       select ${names.map((n) => `r.${n}`).join(', ')}
         from public.checks c,
              jsonb_populate_record(null::public.checks, to_jsonb(c) || jsonb_build_object(
                'id', $2::uuid, 'trigger', 'scheduled', 'previous_check_id', c.id,
                'queued_at', c.queued_at + interval '1 hour',
                'started_at', c.started_at + interval '1 hour',
                'finished_at', c.finished_at + interval '1 hour')) r
        where c.id = $1`,
      [checkId, second],
    );
    await db.query(
      `update public.site_fixes set first_seen_check_id = $2, last_measured_check_id = $2
        where site_id = $1 and rank between 101 and 100 + $3::int`,
      [siteId, second, FOUND],
    );
    // One found again: verified, then reopened by the second check's finish. It is open.
    await db.query(
      `insert into public.fix_events (fix_id, at, kind, check_id)
       select f.id, c.finished_at - x.ago, x.kind, c.id
         from public.site_fixes f, public.checks c,
              (values ('verified', interval '1 minute'), ('reopened', interval '0')) as x (kind, ago)
        where f.site_id = $1 and f.rank = 60 and c.id = $2`,
      [siteId, second],
    );
    await db.query(
      `update public.site_fixes set status = 'reopened' where site_id = $1 and rank = 60`,
      [siteId],
    );
    await db.query(
      `insert into public.fix_events (fix_id, at, kind, check_id)
       select f.id, c.finished_at, 'verified', c.id from public.site_fixes f, public.checks c
        where f.site_id = $1 and f.rank between 1001 and 1000 + $3::int and c.id = $2`,
      [siteId, second, FIXED],
    );
    await db.query(
      `update public.site_fixes
          set status = 'verified_resolved', last_state = 'not_detected', rank = null
        where site_id = $1 and rank between 1001 and 1000 + $2::int`,
      [siteId, FIXED],
    );
    // The live fixes ranked 1 to n again, as the diff leaves them.
    await db.query(
      `update public.site_fixes f set rank = r.n
         from (select id, row_number() over (order by rank) as n from public.site_fixes
                where site_id = $1 and rank is not null) r
        where f.id = r.id`,
      [siteId],
    );
  });

  const compared = (page: BeforeAfterPageView | null): BeforeAfterView => {
    if (page?.kind !== 'compared') throw new Error(`got ${page?.kind}`);
    return page;
  };
  /** As the page reads and draws it. */
  const opened = async (page: number, state: OpenState | null = null) => {
    const account = await read(state ? undefined : { page });
    const { d, known } = await withComparedFixes(account, siteId, { page, state });
    const view = compared(
      clientBeforeAfterView(d, account.viewer, siteId, {}, { page, state, known }),
    );
    return { d, view };
  };

  it('counts every finding, and lists 50 of the open ones', async () => {
    const { d, view } = await opened(1);
    expect(view.measures.rows.find((r) => r.key === 'findings')).toMatchObject({
      before: (TOTAL - FOUND).toLocaleString('en-US'),
      after: OPEN.toLocaleString('en-US'),
      change: `${FIXED} fixed, ${FOUND} first found since`,
    });
    expect(view.open.title).toContain(OPEN.toLocaleString('en-US'));
    expect(view.open.rows).toHaveLength(50);
    expect(view.fixed!.rows).toHaveLength(FIXED);
    // The page shown and the verified ones, not the site's other 3,002.
    expect(d.fixes.length).toBeLessThan(200);
  });

  it('says on each page what it would say with every fix read', async () => {
    const { d, viewer } = await read();
    const records = pgliteCheckReader(db);
    const fixes = await fixesWithoutPackets(records, [siteId]);
    expect(fixes).toHaveLength(TOTAL);
    const whole = {
      ...d,
      fixes,
      fix_events: await eventsOfFixes(records, fixes),
      fixesLeftOut: {},
    };
    const last = Math.ceil(OPEN / 50);
    for (const page of [1, 2, 3, last, last + 1]) {
      const { view } = await opened(page);
      const all = compared(clientBeforeAfterView(whole, viewer, siteId, {}, { page }));
      expect(view, `page ${page}`).toEqual(all);
    }
    // One status of them (S-653): its pages, one past its last, and statuses few or no findings have.
    for (const [state, page] of [
      ['open', 1],
      ['open', 40],
      ['open', last + 1],
      ['reopened', 1],
      ['reopened', 2],
      ['marked_done', 1],
    ] as const) {
      const { d: some, view } = await opened(page, state);
      const all = compared(clientBeforeAfterView(whole, viewer, siteId, {}, { page, state }));
      expect(view, `${state}, page ${page}`).toEqual(all);
      expect(some.fixes.length).toBeLessThan(200);
    }
    const again = (await opened(1, 'reopened')).view.open.rows;
    expect(new Set(again.map((r) => r.status.label))).toEqual(new Set(['open again']));
  });

  it('sends the same few requests on any page, and none that pages through the fixes', async () => {
    const sent = async (page: number, state: OpenState | null = null) => {
      h.log.length = 0;
      await opened(page, state);
      const offsets = (h.log as Call[][])
        .filter((r) => r[0]![1] === 'site_fixes')
        .flatMap((r) => r.filter(([method]) => method === 'range').map(([, from]) => from));
      // The one page of a status is read by its place in the list, which is not paging through it.
      const ofState = state ? [fixesBefore(page)] : [];
      expect(offsets.filter((from) => (from as number) >= 1000)).toEqual(ofState);
      return forFixes().length;
    };
    const first = await sent(1);
    expect(first).toBeLessThan(20);
    expect(await sent(40)).toBeLessThanOrEqual(first + 2);
    expect(await sent(40, 'open')).toBeLessThanOrEqual(first + 2);
  });

  it('is a document of under 300 KB, where every open finding made it 7 MB', async () => {
    const { view } = await opened(2);
    const html = renderToStaticMarkup(createElement(BeforeAfterScreen, { data: view }));
    expect(html).toContain(`51–100 shown, of ${OPEN.toLocaleString('en-US')}`);
    expect(html.length + JSON.stringify(view).length).toBeLessThan(300_000);
  });

  it('asks for nothing more of a site read whole, or one the records do not hold', async () => {
    const account = await read();
    h.log.length = 0;
    const whole = { ...account, d: { ...account.d, fixesLeftOut: {} } };
    expect(await withComparedFixes(whole, siteId)).toEqual({ d: whole.d });
    expect(await withComparedFixes(account, randomUUID())).toEqual({ d: account.d });
    expect(h.log).toHaveLength(0);
  });
});
