/**
 * The repair history's requests as supabase-js sends them (issue #627), answered by a stand-in for
 * PostgREST: which rows each asks for, that lists are read a few rows at a time, that an insert leaves a
 * stored row alone, and that a confirmation names the check and the count it read. The tables are on
 * staging only, so no test here runs them; test-support/memory-history.ts keeps their rules.
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import {
  supabaseRepairHistoryStore,
  type NewOriginals,
  type NewRecheck,
  type RecheckRow,
} from './history-store';

const url = (n: number) => `https://repair.lab.crawlmouse.com/p-${n}`;
const id = (kind: string, n: number) =>
  `${kind}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const never = () => AbortSignal.timeout(60_000);

interface Asked {
  method: string;
  table: string;
  query: URLSearchParams;
  prefer: string;
  body: unknown;
}

/** A store over `answer`, which is given each request and gives its rows. */
function store(answer: (asked: Asked) => unknown[] | { status: number; message: string }) {
  const asked: Asked[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    init?.signal?.throwIfAborted();
    const at = new URL(String(input));
    const one: Asked = {
      method: init?.method ?? 'GET',
      table: at.pathname.split('/').at(-1)!,
      query: at.searchParams,
      prefer: new Headers(init?.headers).get('prefer') ?? '',
      body: init?.body ? JSON.parse(String(init.body)) : null,
    };
    asked.push(one);
    const rows = answer(one);
    return Array.isArray(rows)
      ? new Response(JSON.stringify(rows), { status: 200 })
      : new Response(JSON.stringify({ message: rows.message }), { status: rows.status });
  };
  const sb = createClient('http://127.0.0.1:54321', 'test-only-service-role', {
    auth: { persistSession: false },
    global: { fetch: fetch as typeof globalThis.fetch },
  });
  return { asked, history: supabaseRepairHistoryStore(sb) };
}
/** The first page of a paged read; an empty one after it. */
const onePage = (asked: Asked, rows: unknown[]) =>
  Number(asked.query.get('offset') ?? 0) === 0 ? rows : [];
/** The values of an `in.(…)` filter. */
const listed = (asked: Asked, column: string) =>
  asked.query
    .getAll(column)
    .filter((v) => v.startsWith('in.('))
    .flatMap((v) => v.replace('in.(', '').replace(')', '').split(','));

const originalsRow = (n: number, generation: number) => ({
  fix_id: id('f', n),
  generation,
  fingerprint: String(n).padStart(16, '0'),
  rule_id: 'orphan_pages',
  rule_version: 1,
  urls: [url(n)],
});
const recheck = (n: number, over: Partial<RecheckRow> = {}): RecheckRow => ({
  id: id('a', n),
  fix_id: id('f', n),
  generation: 1,
  check_id: id('c', 1),
  last_confirmed_check_id: id('c', 1),
  confirmed_count: 1,
  failed_urls: [url(n)],
  unknown_urls: [],
  retired_urls: [],
  not_rechecked_urls: [],
  new_failures: 0,
  rule_version: 1,
  ...over,
});

describe('reading', () => {
  it('takes each fix’s highest generation from the keys alone, 100 fixes a request', async () => {
    const { asked, history } = store((a) =>
      onePage(
        a,
        listed(a, 'fix_id').flatMap((fix_id) => [
          { fix_id, generation: 1 },
          ...(fix_id === id('f', 7) ? [{ fix_id, generation: 2 }] : []),
        ]),
      ),
    );
    const ids = Array.from({ length: 150 }, (_, i) => id('f', i));
    const got = await history.generations(ids, never());
    expect(got.size).toBe(150);
    expect(got.get(id('f', 7))).toBe(2);
    expect(got.get(id('f', 8))).toBe(1);
    for (const a of asked) {
      expect(a).toMatchObject({ method: 'GET', table: 'fix_originals' });
      expect(a.query.get('select')).toBe('fix_id,generation');
      expect(listed(a, 'fix_id').length).toBeLessThanOrEqual(100);
    }
  });

  it('reads the lists of the generations named, 25 rows a request', async () => {
    const { asked, history } = store((a) =>
      listed(a, 'fix_id').map((fix_id) =>
        originalsRow(
          Number(fix_id.split('-').at(-1)),
          Number(a.query.get('generation')!.replace('eq.', '')),
        ),
      ),
    );
    const of = new Map(Array.from({ length: 60 }, (_, i) => [id('f', i), i === 5 ? 2 : 1]));
    const got = await history.originals(of, never());
    expect(got).toHaveLength(60);
    expect(got.find((o) => o.fix_id === id('f', 5))!.generation).toBe(2);
    expect(asked).toHaveLength(4);
    for (const a of asked) expect(listed(a, 'fix_id').length).toBeLessThanOrEqual(25);
  });

  it('refuses a stored list it could not have written', async () => {
    const { history } = store(() => [{ ...originalsRow(1, 1), urls: [url(1), url(1)] }]);
    await expect(history.originals(new Map([[id('f', 1), 1]]), never())).rejects.toThrow(
      /not a list of originals/,
    );
  });

  it('takes the newest re-check of the generation named, and reads that row’s lists alone', async () => {
    const keys = [
      { id: id('a', 1), fix_id: id('f', 1), generation: 1 },
      { id: id('a', 2), fix_id: id('f', 1), generation: 2 },
      { id: id('a', 3), fix_id: id('f', 1), generation: 2 },
      // Written after them, against an older generation.
      { id: id('a', 4), fix_id: id('f', 1), generation: 1 },
    ];
    const { asked, history } = store((a) =>
      a.query.get('select') === 'id,fix_id,generation'
        ? onePage(a, keys)
        : [recheck(1, { id: id('a', 3), generation: 2 })],
    );
    const got = await history.latestRechecks(new Map([[id('f', 1), 2]]), never());
    expect(got.map((r) => r.id)).toEqual([id('a', 3)]);
    expect(asked[0]!.query.get('order')).toBe('recorded_at.asc,id.asc');
    expect(listed(asked.at(-1)!, 'id')).toEqual([id('a', 3)]);
  });

  it('asks nothing for no fix', async () => {
    const { asked, history } = store(() => []);
    expect(await history.generations([], never())).toEqual(new Map());
    expect(await history.originals(new Map(), never())).toEqual([]);
    expect(await history.latestRechecks(new Map(), never())).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('throws what the database answers, such as a missing table', async () => {
    const { history } = store(() => ({
      status: 404,
      message: 'relation "public.fix_originals" does not exist',
    }));
    await expect(history.generations([id('f', 1)], never())).rejects.toThrow(
      /repair history: generations: relation "public\.fix_originals" does not exist/,
    );
  });

  it('ends with its signal', async () => {
    const { asked, history } = store(() => []);
    await expect(history.generations([id('f', 1)], AbortSignal.abort())).rejects.toThrow();
    expect(asked).toEqual([]);
  });
});

describe('writing', () => {
  it('inserts originals in pieces of rows and bytes, and leaves a stored row as it is', async () => {
    const { asked, history } = store(() => []);
    const row = (n: number, urls: string[]): NewOriginals => ({
      ...originalsRow(n, 1),
      rule_id: 'orphan_pages',
      urls,
      baseline_check_id: id('c', 1),
      baseline_kind: 'first_seen',
    });
    const long = Array.from({ length: 2_000 }, (_, i) => `${url(i)}/${'x'.repeat(400)}`);
    await history.freeze(
      [...Array.from({ length: 150 }, (_, i) => row(i, [url(i)])), row(200, long), row(201, long)],
      never(),
    );
    expect(asked.flatMap((a) => a.body as unknown[])).toHaveLength(152);
    expect(asked.length).toBeGreaterThanOrEqual(3);
    for (const a of asked) {
      expect(a).toMatchObject({ method: 'POST', table: 'fix_originals' });
      expect((a.body as unknown[]).length).toBeLessThanOrEqual(100);
      expect(JSON.stringify(a.body).length).toBeLessThanOrEqual(1024 * 1024);
      expect(a.query.get('on_conflict')).toBe('fix_id,generation');
      expect(a.prefer).toContain('resolution=ignore-duplicates');
    }
  });

  it('inserts re-checks under the key of fix, generation and check, and leaves a stored row as it is', async () => {
    const { asked, history } = store(() => []);
    const row: NewRecheck = {
      fix_id: id('f', 1),
      generation: 1,
      check_id: id('c', 1),
      last_confirmed_check_id: id('c', 1),
      failed_urls: [url(1)],
      unknown_urls: [],
      retired_urls: [],
      not_rechecked_urls: [],
      new_failures: 0,
      rule_version: 1,
    };
    await history.record([row], never());
    expect(asked).toMatchObject([{ method: 'POST', table: 'fix_rechecks', body: [row] }]);
    expect(asked[0]!.query.get('on_conflict')).toBe('fix_id,generation,check_id');
    expect(asked[0]!.prefer).toContain('resolution=ignore-duplicates');
  });

  it('confirms a row only while it names the check and the count that were read', async () => {
    const { asked, history } = store(() => []);
    const seen = { last_confirmed_check_id: id('c', 4), confirmed_count: 3 };
    await history.confirm([recheck(1), recheck(2), recheck(3, seen)], id('c', 9), never());
    expect(asked).toHaveLength(2);
    expect(asked[0]).toMatchObject({
      method: 'PATCH',
      table: 'fix_rechecks',
      body: { last_confirmed_check_id: id('c', 9), confirmed_count: 2 },
    });
    expect(listed(asked[0]!, 'id')).toEqual([id('a', 1), id('a', 2)]);
    expect(asked[0]!.query.get('last_confirmed_check_id')).toBe(`eq.${id('c', 1)}`);
    expect(asked[0]!.query.get('confirmed_count')).toBe('eq.1');
    expect(asked[1]!.body).toEqual({ last_confirmed_check_id: id('c', 9), confirmed_count: 4 });
    expect(listed(asked[1]!, 'id')).toEqual([id('a', 3)]);
    expect(asked[1]!.query.get('last_confirmed_check_id')).toBe(`eq.${id('c', 4)}`);
    expect(asked[1]!.query.get('confirmed_count')).toBe('eq.3');
  });

  it('asks nothing for no row', async () => {
    const { asked, history } = store(() => []);
    await history.freeze([], never());
    await history.record([], never());
    await history.confirm([], id('c', 1), never());
    expect(asked).toEqual([]);
  });
});
