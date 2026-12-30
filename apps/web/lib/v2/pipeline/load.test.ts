import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { buildCheck, type BuiltCheck } from '@crawlmouse/engine/v2/pipeline';
import type { BatchResult, CrawlPage } from '@crawlmouse/types/v2';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { recordedBuild } from '../../../../../packages/engine/fixtures/v2/build/recorded';
import { applyAllMigrations, freshDb } from '../../../__tests__/helpers/pglite-migrations';
import { personalAccount, signUp } from '../../../__tests__/helpers/v2-check-tables';
import { loadCheck, supabaseCheckReader, type EdgeRead } from './load';
import { errorLinkTargets, linksFacts, linkSpelling } from '../view/segment/links-facts';
import { pageVantage, persistBuiltCheck } from './persist';
import { pgliteCheckReader, pglitePersistDb, seedRunningCheck } from './test-support/pglite';
import type { CheckReader, ReadOptions, ReadTable } from './types';

/**
 * loadCheck reads a persisted check back as a CheckDataset. That it reads back exactly what the
 * engine built is round-trip.test.ts; this file holds what it refuses, what it reads beyond the
 * check's own rows, and how supabaseCheckReader pages through PostgREST.
 */

let built: BuiltCheck;
let base: PGlite;
let db: PGlite;
const crawlRows = (batches: readonly unknown[]): CrawlPage[] =>
  (batches as BatchResult[]).flatMap((b) => (b.kind === 'crawl' ? b.pages : []));
const vantage = () => pageVantage(crawlRows(recordedBuild().batches));
const CHECK = () => built.check.id;

beforeAll(async () => {
  built = buildCheck(recordedBuild());
  base = await freshDb();
  await applyAllMigrations(base);
}, 120_000);

/** Persists the built check, for a site kept by `accountId` when one is given. */
async function persisted(accountId: string | null = null): Promise<void> {
  const input = recordedBuild();
  await seedRunningCheck(db, { ...input.site, account_id: accountId }, input.check);
  await persistBuiltCheck(pglitePersistDb(db), {
    built,
    vantage: vantage(),
    map_path: null,
    read: [],
  });
}

/** A reader that records which tables it was asked for, and each read of them. */
function recordingReader(inner: CheckReader) {
  const asked: ReadTable[] = [];
  const reads: { table: ReadTable; column: string; values: number; options?: ReadOptions }[] = [];
  const read: CheckReader = {
    rows: (table, column, values, options) => {
      asked.push(table);
      reads.push({ table, column, values: values.length, ...(options ? { options } : {}) });
      return inner.rows(table, column, values, options);
    },
  };
  return { read, asked, reads };
}

describe('loadCheck on the database', () => {
  beforeEach(async () => {
    db = (await base.clone()) as PGlite;
  });
  afterEach(async () => {
    await db.close();
  });

  it('reads a persisted check as a measured dataset, every collection the check’s', async () => {
    await persisted();
    const d = await loadCheck(pgliteCheckReader(db), CHECK());
    expect(d.provenance).toBe('measured');
    expect(d.as_of).toBe(built.check.finished_at);
    expect(d.description).toContain(built.check.id);
    expect(d.checks.map((c) => c.id)).toEqual([CHECK()]);
    expect(d.page_results).toHaveLength(built.page_results.length);
    expect(d.link_edges).toHaveLength(built.link_edges.length);
    expect(d.access_tests).toHaveLength(built.access_tests.length);
    expect(d.fixes).toHaveLength(built.fixes.length);
    expect(d.changes).toHaveLength(built.changes.length);
    expect(d.lineages.map((l) => l.id)).toEqual([
      built.lineages.grading.id,
      built.lineages.fetching.id,
    ]);
  });

  it('refuses a check that does not exist', async () => {
    await expect(loadCheck(pgliteCheckReader(db), randomUUID())).rejects.toThrow(/not found/);
  });

  it.each([
    ['queued', `status = 'queued', started_at = null, progress = null`],
    ['running', `status = 'running'`],
    [
      'failed',
      `status = 'failed', failure_reason = 'stalled', finished_at = now(), progress = null`,
    ],
    [
      'deferred',
      `status = 'deferred', started_at = null, progress = null, deferred_until = now() + interval '1 hour'`,
    ],
  ])('refuses a %s check: only a finished or partial check is read back', async (status, set) => {
    const input = recordedBuild();
    await seedRunningCheck(db, input.site, input.check);
    await db.query(`update public.checks set ${set} where id = $1`, [CHECK()]);
    await expect(loadCheck(pgliteCheckReader(db), CHECK())).rejects.toThrow(
      new RegExp(`is ${status}`),
    );
  });

  it('a kept site reads back with no accounts or seats, by design: the reader is never asked for them', async () => {
    const user = await signUp(db, `load-${randomUUID()}@example.com`);
    const { accountId } = await personalAccount(db, user);
    await persisted(accountId);
    const { read, asked } = recordingReader(pgliteCheckReader(db));
    const d = await loadCheck(read, CHECK());
    expect(d.sites[0]!.account_id).toBe(accountId);
    expect(d.accounts).toEqual([]);
    expect(d.seats).toEqual([]);
    expect(asked).not.toContain('accounts');
    expect(asked).not.toContain('seats');
  });

  it('reads the site’s client report from report_schedules', async () => {
    const user = await signUp(db, `report-${randomUUID()}@example.com`);
    const { accountId } = await personalAccount(db, user);
    await persisted(accountId);
    const report = {
      cadence: 'monthly',
      iso_weekday: 1,
      time_local: '08:00',
      timezone: 'Europe/London',
      send_when_unchanged: false,
      open_tracking: true,
      page_slug: 'built',
      paused_by_recipient_at: null,
    };
    await db.query(
      `insert into public.report_schedules (site_id, account_id, cadence, iso_weekday, time_local,
         timezone, send_when_unchanged, open_tracking, page_slug)
       values ($1, $2, 'monthly', 1, '08:00', 'Europe/London', false, true, 'built')`,
      [built.check.site_id, accountId],
    );
    const d = await loadCheck(pgliteCheckReader(db), CHECK());
    expect(d.sites[0]!.client_report).toEqual(report);
  });

  describe('each screen reads only the link edges it draws (e1 notes 030, 031)', () => {
    const linkReads = async (edges: EdgeRead) => {
      const { read, reads } = recordingReader(pgliteCheckReader(db));
      const d = await loadCheck(read, CHECK(), edges);
      return { d, reads, edgeReads: reads.filter((r) => r.table === 'link_edges') };
    };

    it('the same tables, in the same number of reads, whichever edges are asked for', async () => {
      await persisted();
      const plan = async (e: EdgeRead) =>
        (await linkReads(e)).reads.filter((r) => r.table !== 'link_edges').map((r) => r.table);
      const all = await plan('all');
      expect(await plan('none')).toEqual(all);
      expect(await plan('into-errors')).toEqual(all);
      // The read plan, pinned: a new read is a decision, not a drift.
      expect([...all].sort()).toEqual(
        [
          'access_tests',
          'changes',
          'checks',
          'checks',
          'fix_events',
          'measurement_lineages',
          'page_results',
          'report_schedules',
          'site_fixes',
          'sites',
          'usage_events',
        ].sort(),
      );
    });

    it('none: no edge is read', async () => {
      await persisted();
      const { d, edgeReads } = await linkReads('none');
      expect(edgeReads).toEqual([]);
      expect(d.link_edges).toEqual([]);
    });

    /** The persisted check with one linked page answering 404, so there is an error to link into. */
    async function withBrokenPage() {
      await persisted();
      const target = built.link_edges.find((e) => e.from_url !== e.to_url)!.to_url;
      await db.query(
        `update public.page_results set status_code = 404 where check_id = $1 and url = $2`,
        [CHECK(), target],
      );
      return target;
    }

    it('into-errors: the edges into the error pages and one more, by to_url within the check, and linksFacts reads the same as from every edge', async () => {
      const target = await withBrokenPage();
      const all = (await linkReads('all')).d;
      const { d, edgeReads } = await linkReads('into-errors');
      const targets = errorLinkTargets(all.page_results);
      expect(targets).toContain(target);
      expect(edgeReads).toEqual([
        {
          table: 'link_edges',
          column: 'to_url',
          values: targets.length,
          options: { where: { check_id: CHECK() } },
        },
        { table: 'link_edges', column: 'check_id', values: 1, options: { limit: 1 } },
      ]);
      // Every edge into an error page, worked out here from the whole graph, and at most one other.
      const into = all.link_edges.filter((e) => targets.includes(linkSpelling(e.to_url)));
      expect(into.length).toBeGreaterThan(0);
      for (const e of into) expect(d.link_edges).toContainEqual(e);
      expect(d.link_edges.length - into.length).toBeLessThanOrEqual(1);
      expect(d.link_edges.length).toBeLessThan(all.link_edges.length);
      const check = all.checks.find((c) => c.id === CHECK())!;
      expect(check.coverage!.links_not_all_held).not.toBeNull();
      expect(linksFacts(d, check)).toEqual(linksFacts(all, check));
    });

    it('into-errors on a check stored before the count was kept reads every edge', async () => {
      await withBrokenPage();
      await db.query(
        `update public.checks set coverage = jsonb_set(coverage, '{links_not_all_held}', 'null') where id = $1`,
        [CHECK()],
      );
      const { d, edgeReads } = await linkReads('into-errors');
      expect(edgeReads).toEqual([{ table: 'link_edges', column: 'check_id', values: 1 }]);
      expect(d.link_edges).toHaveLength(built.link_edges.length);
    });

    it('all: one read of the check’s edges, every edge', async () => {
      await persisted();
      const { d, edgeReads } = await linkReads('all');
      expect(edgeReads).toEqual([{ table: 'link_edges', column: 'check_id', values: 1 }]);
      expect(d.link_edges).toHaveLength(built.link_edges.length);
    });
  });

  it('a fix first seen by a later check of the site is not this check’s', async () => {
    await persisted();
    const later = randomUUID();
    await db.query(
      `insert into public.checks (id, site_id, status, trigger, grade_version, queued_at, started_at,
         finished_at, failure_reason)
       values ($1, $2, 'failed', 'manual', '2.0.0', $3::timestamptz + interval '1 day',
               $3::timestamptz + interval '1 day', $3::timestamptz + interval '1 day', 'stalled')`,
      [later, built.check.site_id, built.check.queued_at],
    );
    const theirs = built.fixes[0]!;
    await db.query(
      `insert into public.site_fixes (id, site_id, fingerprint, number, type, section, title,
         recommendation_class, status, last_state, last_measured_check_id, first_seen_check_id,
         confidence, affected_pages, rank, effect)
       values ($1, $2, 'ffffffffffffffff', 99, $3, $4, 'later', $5, 'open', 'detected', $6, $6,
               'confirmed', 1, 99, $7::jsonb)`,
      [
        randomUUID(),
        built.check.site_id,
        theirs.type,
        theirs.section,
        theirs.recommendation_class,
        later,
        JSON.stringify(theirs.effect),
      ],
    );
    const d = await loadCheck(pgliteCheckReader(db), CHECK());
    expect(d.fixes.map((f) => f.number)).toEqual(built.fixes.map((f) => f.number));
  });
});

// ─── supabaseCheckReader ──────────────────────────────────────────────────────────────────────────

interface Call {
  table: string;
  select?: string;
  not?: [string, string, unknown];
  in?: [string, readonly string[]];
  order: string[];
  range?: [number, number];
}

/** A supabase-js stand-in: `pages[table]` answers each successive range request of that table. */
function fakeClient(pages: Record<string, unknown[][]>, error: unknown = null) {
  const calls: Call[] = [];
  const served: Record<string, number> = {};
  const sb = {
    from(table: string) {
      const call: Call = { table, order: [] };
      calls.push(call);
      const query = {
        select: (columns: string) => {
          call.select = columns;
          return query;
        },
        not: (column: string, operator: string, value: unknown) => {
          call.not = [column, operator, value];
          return query;
        },
        in: (column: string, values: readonly string[]) => {
          call.in = [column, values];
          return query;
        },
        order: (column: string) => {
          call.order.push(column);
          return query;
        },
        range: async (from: number, to: number) => {
          call.range = [from, to];
          if (error) return { data: null, error };
          const k = (served[table] = (served[table] ?? 0) + 1) - 1;
          return { data: pages[table]?.[k] ?? [], error: null };
        },
      };
      return query;
    },
  } as unknown as SupabaseClient;
  return { sb, calls };
}

describe('supabaseCheckReader', () => {
  const rows = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ i: from + i }));

  it('reads page after page until one comes back empty, so a row cap cannot cut a list short', async () => {
    // A server whose cap (500) is below the page asked for still returns every row.
    const { sb, calls } = fakeClient({
      page_results: [rows(500), rows(500, 500), rows(120, 1000), []],
    });
    const got = await supabaseCheckReader(sb).rows('page_results', 'check_id', ['c']);
    expect(got).toEqual(rows(1120));
    expect(calls.map((c) => c.range)).toEqual([
      [0, 999],
      [500, 1499],
      [1000, 1999],
      [1120, 2119],
    ]);
  });

  it('orders each page by the table’s primary key, so pages do not overlap', async () => {
    const { sb, calls } = fakeClient({ access_tests: [rows(3), []] });
    await supabaseCheckReader(sb).rows('access_tests', 'check_id', ['c']);
    expect(calls[0]!.order).toEqual(['id', 'check_month']);
    expect(calls[0]!.in).toEqual(['check_id', ['c']]);
  });

  it('asks for at most 100 values at a time, and joins the answers', async () => {
    const ids = Array.from({ length: 230 }, (_, i) => `f${i}`);
    const { sb, calls } = fakeClient({
      fix_events: [rows(2), [], rows(1, 2), [], rows(1, 3), []],
    });
    const got = await supabaseCheckReader(sb).rows('fix_events', 'fix_id', ids);
    expect(got).toEqual(rows(4));
    expect(calls.filter((c) => c.range![0] === 0).map((c) => c.in![1].length)).toEqual([
      100, 100, 30,
    ]);
  });

  it('throws on an error, naming the table, code and message', async () => {
    const { sb } = fakeClient({}, { code: '42501', message: 'permission denied for table checks' });
    await expect(supabaseCheckReader(sb).rows('checks', 'id', ['c'])).rejects.toThrow(
      /checks.*42501.*permission denied/,
    );
  });

  it('asks for the named columns alone, and for the rows whose column is not null', async () => {
    const { sb, calls } = fakeClient({ site_fixes: [rows(1), [], rows(1), []] });
    const read = supabaseCheckReader(sb);
    await read.rows('site_fixes', 'site_id', ['s'], { columns: ['id', 'title'] });
    await read.rows('site_fixes', 'site_id', ['s'], { columns: ['id'], notNull: 'packet' });
    expect(calls.map((c) => [c.select, c.not])).toEqual([
      ['id, title', undefined],
      ['id, title', undefined],
      ['id', ['packet', 'is', null]],
      ['id', ['packet', 'is', null]],
    ]);
  });

  it('asks for every column where none is named', async () => {
    const { sb, calls } = fakeClient({ checks: [[]] });
    await supabaseCheckReader(sb).rows('checks', 'id', ['c']);
    expect(calls.map((c) => c.select)).toEqual(['*']);
  });

  describe('counted', () => {
    /** Pages of rows, each answered with how many match (`total`), or with no count. */
    const counting = (pages: Record<string, unknown>[][], total: number | null) => {
      const asked: { options: unknown; range: [number, number] }[] = [];
      const sb = {
        from: () => {
          let options: unknown;
          const query = {
            select: (_: string, o?: unknown) => ((options = o), query),
            in: () => query,
            order: () => query,
            range: async (from: number, to: number) => {
              asked.push({ options, range: [from, to] });
              return { data: pages[asked.length - 1] ?? [], error: null, count: total };
            },
          };
          return query;
        },
      } as unknown as SupabaseClient;
      return {
        asked,
        read: () => supabaseCheckReader(sb, { counted: true }).rows('checks', 'id', ['c']),
      };
    };

    it('asks once for a list the first page holds whole', async () => {
      const { asked, read } = counting([rows(3)], 3);
      expect(await read()).toEqual(rows(3));
      expect(asked).toEqual([{ options: { count: 'exact' }, range: [0, 999] }]);
    });

    it('reads to the empty page when more match than the first page holds, whatever the cap', async () => {
      const { asked, read } = counting([rows(500), rows(120, 500), []], 620);
      expect(await read()).toEqual(rows(620));
      expect(asked.map((a) => a.range)).toEqual([
        [0, 999],
        [500, 1499],
        [620, 1619],
      ]);
      expect(asked.map((a) => a.options)).toEqual([{ count: 'exact' }, undefined, undefined]);
    });

    it('reads to the empty page when the answer has no count', async () => {
      const { asked, read } = counting([rows(3), []], null);
      expect(await read()).toEqual(rows(3));
      expect(asked).toHaveLength(2);
    });
  });

  it('asks nothing for no values', async () => {
    const { sb, calls } = fakeClient({});
    expect(await supabaseCheckReader(sb).rows('fix_events', 'fix_id', [])).toEqual([]);
    expect(calls).toEqual([]);
  });
});

/**
 * A PostgREST stand-in over in-memory rows, for the filters supabaseCheckReader sends: eq, in, gte,
 * lt, the keyset `or`, order, limit and range. Each awaited query is one request.
 */
function postgrest(tables: Record<string, Record<string, unknown>[]>, cap = 1000) {
  const requests: { table: string; offset: boolean }[] = [];
  const sb = {
    from(table: string) {
      const preds: ((r: Record<string, unknown>) => boolean)[] = [];
      const order: string[] = [];
      const run = (from: number, to: number, offset: boolean) => {
        requests.push({ table, offset });
        const rows = (tables[table] ?? [])
          .filter((r) => preds.every((p) => p(r)))
          .sort((a, b) => {
            for (const k of order) {
              const [x, y] = [String(a[k]), String(b[k])];
              if (x !== y) return x < y ? -1 : 1;
            }
            return 0;
          });
        return { data: rows.slice(from, Math.min(to + 1, from + cap)), error: null };
      };
      const q = {
        select: () => q,
        eq: (k: string, v: string) => (preds.push((r) => String(r[k]) === v), q),
        in: (k: string, vs: readonly string[]) => (preds.push((r) => vs.includes(String(r[k]))), q),
        gte: (k: string, v: string) => (preds.push((r) => String(r[k]) >= v), q),
        lt: (k: string, v: string) => (preds.push((r) => String(r[k]) < v), q),
        or: (s: string) => {
          const m = /^from_hash\.gt\.(\w+),and\(from_hash\.eq\.(\w+),to_hash\.gt\.(\w+)\)$/.exec(s);
          if (!m || m[1] !== m[2]) throw new Error(`postgrest: unexpected or ${s}`);
          const [f, t] = [m[1]!, m[3]!];
          preds.push(
            (r) => String(r.from_hash) > f || (r.from_hash === f && String(r.to_hash) > t),
          );
          return q;
        },
        order: (k: string) => (order.push(k), q),
        limit: async (n: number) => run(0, n - 1, false),
        range: async (from: number, to: number) => run(from, to, true),
      };
      return q;
    },
  } as unknown as SupabaseClient;
  return { sb, requests };
}

describe('supabaseCheckReader on a check’s whole link graph', () => {
  const hex = (n: number) => (n.toString(16).padStart(8, '0') + 'a'.repeat(56)).slice(0, 64);
  /** `n` edges of check c and 5 of another check, from_hash spread over the hex range. */
  const edges = (n: number) => [
    ...Array.from({ length: n }, (_, i) => ({
      check_id: 'c',
      from_hash: hex((i * 2654435761) % 2 ** 32),
      to_hash: hex(i),
      i,
    })),
    ...Array.from({ length: 5 }, (_, i) => ({
      check_id: 'other',
      from_hash: hex(i),
      to_hash: hex(i),
      i: -1,
    })),
  ];

  it('reads every edge of the check exactly once, by key, never at an offset', async () => {
    const { sb, requests } = postgrest({ link_edges: edges(5_321) });
    const got = await supabaseCheckReader(sb).rows('link_edges', 'check_id', ['c']);
    expect(got.map((r) => r.i).sort((a, b) => Number(a) - Number(b))).toEqual(
      Array.from({ length: 5_321 }, (_, i) => i),
    );
    expect(requests.every((r) => !r.offset)).toBe(true);
  });

  it('a 2,000-page check’s 199,999 edges in at most 232 requests, 16 at a time, where offset pages took 201 one after another', async () => {
    const { sb, requests } = postgrest({ link_edges: edges(199_999) });
    const got = await supabaseCheckReader(sb).rows('link_edges', 'check_id', ['c']);
    expect(got).toHaveLength(199_999);
    // Each lane reads its full pages and then one page that comes back empty: at most
    // 200 full pages, plus one part-full and one empty page in each of the 16 lanes.
    expect(requests.length).toBeLessThanOrEqual(200 + 16 + 16);
  });

  it('a server row cap below the page asked for still returns every edge', async () => {
    // 16,001 edges in 16 lanes is about 1,000 a lane: more than one capped page in every lane.
    const { sb } = postgrest({ link_edges: edges(16_001) }, 400);
    const got = await supabaseCheckReader(sb).rows('link_edges', 'check_id', ['c']);
    expect(new Set(got.map((r) => r.i)).size).toBe(16_001);
    expect(got).toHaveLength(16_001);
  });
});
