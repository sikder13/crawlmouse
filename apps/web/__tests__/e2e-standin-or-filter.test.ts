/**
 * The e2e walk's PostgREST stand-in (tests/e2e/harness/standin.ts): its query-string filters,
 * a top-level `or=(…)` logic tree among them, on GET, HEAD and the `count=exact` recount.
 * The two `or` shapes are the ones the app sends: listMyAudits' expiry
 * (apps/web/lib/audits.ts) and edgesByKeyset's keyset page (apps/web/lib/v2/pipeline/load.ts).
 */
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb } from './helpers/pglite-migrations';
import { postgrestOver } from './helpers/postgrest-pglite';

// The harness lives outside this package (its imports resolve from the repository root), so it is
// loaded at run time with the shapes this test uses, rather than pulled into this package's tsc.
const HARNESS = '../../../tests/e2e/harness/';
interface Harness {
  logicTerms(list: string): string[];
  rest(c: SupabaseClient, req: IncomingMessage, res: ServerResponse, url: URL): Promise<unknown>;
  embeddingClient(db: PGlite, client: SupabaseClient): SupabaseClient;
}
let h: Harness;
const logicTerms = (list: string) => h.logicTerms(list);

let db: PGlite;

beforeAll(async () => {
  h = {
    ...((await import(/* @vite-ignore */ `${HARNESS}standin`)) as Harness),
    ...((await import(/* @vite-ignore */ `${HARNESS}embed`)) as Harness),
  };
  db = await freshDb();
  await db.exec(`
    create table public.audits (id int primary key, expires_at timestamptz);
    insert into public.audits values
      (1, null), (2, now() + interval '1 day'), (3, now() - interval '1 day'), (4, null);
    create table public.link_edges (
      check_id text not null, from_hash text not null, to_hash text not null,
      primary key (check_id, from_hash, to_hash)
    );
    insert into public.link_edges values
      ('k', 'a', '9'), ('k', 'b', '1'), ('k', 'b', '2'), ('k', 'b', '3'), ('k', 'c', '0'),
      ('k', 'd', '5'), ('other', 'b', '9'), ('other', 'c', '1');
    grant all on public.audits, public.link_edges to service_role;
  `);
});

afterAll(async () => {
  await db.close();
});

interface Answer {
  status: number;
  headers: Record<string, string>;
  body: string;
}

async function call(
  method: 'GET' | 'HEAD',
  table: string,
  params: [string, string][],
  headers: Record<string, string> = {},
): Promise<Answer> {
  const url = new URL(`http://127.0.0.1/rest/v1/${table}?${new URLSearchParams(params)}`);
  const req = Object.assign(Readable.from([]), { method, headers }) as unknown as IncomingMessage;
  const out: Answer = { status: 0, headers: {}, body: '' };
  const res = {
    writeHead(status: number, h: Record<string, string> = {}) {
      out.status = status;
      out.headers = h;
    },
    end(b?: string) {
      out.body = b ?? '';
    },
  } as unknown as ServerResponse;
  await h.rest(h.embeddingClient(db, postgrestOver(db)), req, res, url);
  return out;
}

const rows = (a: Answer) => JSON.parse(a.body) as Record<string, unknown>[];
const edges = (a: Answer) => rows(a).map((r) => `${r.check_id}:${r.from_hash}${r.to_hash}`);

describe('logicTerms', () => {
  it('splits at depth-0 commas only', () => {
    expect(logicTerms('from_hash.gt.b,and(from_hash.eq.b,to_hash.gt.2)')).toEqual([
      'from_hash.gt.b',
      'and(from_hash.eq.b,to_hash.gt.2)',
    ]);
    expect(logicTerms('expires_at.is.null,expires_at.gt.2026-12-19T11:12:12.000Z')).toEqual([
      'expires_at.is.null',
      'expires_at.gt.2026-12-19T11:12:12.000Z',
    ]);
  });

  it('refuses unbalanced parentheses, empty terms and quoted values', () => {
    expect(() => logicTerms('a.eq.1,and(b.eq.2')).toThrow(/unbalanced/);
    expect(() => logicTerms('a.eq.1),b.eq.2')).toThrow(/unbalanced/);
    expect(() => logicTerms('a.eq.1,,b.eq.2')).toThrow(/empty term/);
    expect(() => logicTerms('a.eq."x,y"')).toThrow(/quoted/);
  });
});

describe('or=(…) on audits: expires_at.is.null or expires_at.gt.<iso>', () => {
  const now = new Date().toISOString();
  const or: [string, string] = ['or', `(expires_at.is.null,expires_at.gt.${now})`];

  it('GET returns the unexpired rows only', async () => {
    const a = await call('GET', 'audits', [['select', 'id'], or, ['order', 'id.asc']]);
    expect(a.status).toBe(200);
    expect(rows(a).map((r) => r.id)).toEqual([1, 2, 4]);
  });

  it('combines with a column filter as a conjunction', async () => {
    const a = await call('GET', 'audits', [['select', 'id'], ['id', 'gte.2'], or, ['order', 'id']]);
    expect(rows(a).map((r) => r.id)).toEqual([2, 4]);
  });

  it('HEAD with count=exact counts the same rows', async () => {
    const a = await call('HEAD', 'audits', [['select', 'id'], or], { prefer: 'count=exact' });
    expect(a.status).toBe(200);
    expect(a.headers['content-range']).toBe('*/3');
  });

  it('GET with count=exact recounts with the or filter before the limit', async () => {
    const a = await call('GET', 'audits', [['select', 'id'], or, ['order', 'id'], ['limit', '1']], {
      prefer: 'count=exact',
    });
    expect(rows(a).map((r) => r.id)).toEqual([1]);
    expect(a.headers['content-range']).toBe('0-0/3');
  });
});

describe('or=(…, and(…)) on link_edges: the keyset page after (b, 2)', () => {
  const keyset: [string, string] = ['or', '(from_hash.gt.b,and(from_hash.eq.b,to_hash.gt.2))'];
  const ordered: [string, string][] = [
    ['select', '*'],
    ['check_id', 'eq.k'],
    keyset,
    ['order', 'from_hash,to_hash'],
  ];

  it('GET returns the rows after the key, in this check only', async () => {
    const a = await call('GET', 'link_edges', ordered);
    expect(a.status).toBe(200);
    expect(edges(a)).toEqual(['k:b3', 'k:c0', 'k:d5']);
  });

  it('with the shard bounds edgesByKeyset adds (gte, lt) and a limit', async () => {
    const a = await call('GET', 'link_edges', [
      ...ordered,
      ['from_hash', 'gte.b'],
      ['from_hash', 'lt.d'],
      ['limit', '1'],
    ]);
    expect(edges(a)).toEqual(['k:b3']);
  });

  it('count=exact on GET and HEAD counts the same rows', async () => {
    const g = await call('GET', 'link_edges', [...ordered, ['limit', '2']], {
      prefer: 'count=exact',
    });
    expect(edges(g)).toEqual(['k:b3', 'k:c0']);
    expect(g.headers['content-range']).toBe('0-1/3');
    const h = await call('HEAD', 'link_edges', ordered, { prefer: 'count=exact' });
    expect(h.headers['content-range']).toBe('*/3');
  });

  it('an or nested inside the and is a branch of its own', async () => {
    const a = await call('GET', 'link_edges', [
      ['select', '*'],
      ['or', '(from_hash.eq.a,and(check_id.eq.other,or(to_hash.eq.9,to_hash.eq.1)))'],
      ['order', 'check_id,from_hash'],
    ]);
    expect(edges(a)).toEqual(['k:a9', 'other:b9', 'other:c1']);
  });
});

describe('the simple filters still work', () => {
  const ids = async (params: [string, string][]) =>
    rows(await call('GET', 'audits', [['select', 'id'], ...params, ['order', 'id']])).map(
      (r) => r.id,
    );

  it('eq, neq, gte, gt, lt, in, is and not.is', async () => {
    expect(await ids([['id', 'eq.2']])).toEqual([2]);
    expect(await ids([['id', 'neq.2']])).toEqual([1, 3, 4]);
    expect(await ids([['id', 'gte.3']])).toEqual([3, 4]);
    expect(await ids([['id', 'gt.3']])).toEqual([4]);
    expect(await ids([['id', 'lt.2']])).toEqual([1]);
    expect(await ids([['id', 'in.(1,3)']])).toEqual([1, 3]);
    expect(await ids([['expires_at', 'is.null']])).toEqual([1, 4]);
    expect(await ids([['expires_at', 'not.is.null']])).toEqual([2, 3]);
    expect(
      await ids([
        ['id', 'gte.2'],
        ['id', 'lt.4'],
      ]),
    ).toEqual([2, 3]);
  });
});

describe('an embed whose rows the request filters, orders and limits (readSiteCheck, issue #582)', () => {
  const embed = (...params: [string, string][]) =>
    call('GET', 'embed_parents', [
      ['select', 'id,embed_children!embed_children_parent_fkey(id,state)'],
      ...params,
      ['order', 'id'],
    ]);

  it('narrows the embedded rows, and keeps a parent left with none', async () => {
    await db.exec(`
      create table public.embed_parents (id int primary key);
      create table public.embed_children (
        id int primary key, state text not null,
        parent int constraint embed_children_parent_fkey references public.embed_parents (id)
      );
      insert into public.embed_parents values (1), (2);
      insert into public.embed_children values (10, 'on', 1), (11, 'on', 1), (12, 'off', 1), (13, 'off', 2);
      grant all on public.embed_parents, public.embed_children to service_role;
    `);
    const on: [string, string] = ['embed_children.state', 'in.(on)'];
    expect(rows(await embed(on, ['embed_children.order', 'id.desc']))).toEqual([
      {
        id: 1,
        embed_children: [
          { id: 11, state: 'on' },
          { id: 10, state: 'on' },
        ],
      },
      { id: 2, embed_children: [] },
    ]);
    const first = rows(
      await embed(on, ['embed_children.order', 'id.asc'], ['embed_children.limit', '1']),
    );
    expect(first[0]).toEqual({ id: 1, embed_children: [{ id: 10, state: 'on' }] });
  });
});

describe('shapes that are not modelled still fail loudly', () => {
  it.each([
    ['an unmodelled operator in a term', ['or', '(id.like.1,id.eq.2)']],
    ['an unmodelled column operator', ['id', 'like.1']],
    ['or without its parentheses', ['or', 'id.eq.1,id.eq.2']],
    ['a top-level and', ['and', '(id.eq.1,id.eq.2)']],
    ['a negated logic tree in a term', ['or', '(not.and(id.eq.1,id.eq.2),id.eq.3)']],
    ['a quoted value', ['or', '(id.eq."1",id.eq.2)']],
  ] as const)('%s', async (_name, param) => {
    await expect(call('GET', 'audits', [['select', 'id'], [...param]])).rejects.toThrow(
      /standin: .*not modelled|standin: a quoted value/,
    );
  });
});
