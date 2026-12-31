/**
 * A PostgREST stand-in over PGlite, so a service-role port that ships runs its own query-builder
 * calls against the migrated schema (the v2 webhook's `supabaseWebhookDb` in
 * apps/web/lib/billing/webhook-db.ts). Each request is one transaction as `service_role`, as
 * PostgREST runs one, and answers the way supabase-js does: `{ data, error }`; timestamps as ISO
 * strings and bigints as numbers; a database error as `{ code, message, details, hint }`;
 * `maybeSingle` as the one row, null for none, PGRST116 for more.
 *
 * Modelled: `from(table)` with `select` (its options as `{ count: 'exact', head: true }`, which
 * answers `count` and no rows, or `{ count: 'exact' }`, which answers the page of rows and how many
 * match, whatever the page and `maxRows` leave out), `insert`, `upsert` (`onConflict` required,
 * `ignoreDuplicates`), `update` and `delete`; the filters `eq`, `neq`, `gte`, `gt`, `lt`, `like`, `is`,
 * `anyOf(branches)` (a disjunction of filter-call branches, for PostgREST's `or=(…)`),
 * `not(column, 'is' | 'eq', value)`, `filter(column, 'is' | 'not.is', value)` and `in`; `select(columns)` after
 * `insert` or `update`, which returns the written rows as PostgREST's `return=representation` does; `order`, `limit`, `range` and `maybeSingle` after a
 * `select`, and `single` (one row, else PGRST116, as for none); and `rpc(fn, args)` for a function that returns one value, or, for a set-returning
 * function (`returns table` / `setof`), its rows as an array, as PostgREST answers one.
 * A `select` may embed the rows of tables that point at this one by a named foreign key,
 * `child!child_key_fkey(columns)`: an array under the child's name, as PostgREST answers one, read
 * in the same statement, so row security and grants apply to it too. On it, `in('child.column', …)`
 * filters, and `order` and `limit` with `referencedTable`, act on the embedded rows alone. The row a
 * key of this table points at embeds the same way, `parent!this_key_fkey(columns)`: one object, or
 * null when the reader may not read it.
 * `maxRows` caps every read, a set-returning function's rows included, as PostgREST's `db-max-rows`
 * does. The builders carry no other method, so a call a port adds throws in its test
 * until it is modelled here.
 *
 * `log` receives each request as the calls that built it, when it is sent. `before` runs ahead of
 * each request with those calls, for a test that changes the database between two requests.
 * `as` runs each request as a signed-in caller instead (`authenticated`, with that user as the JWT
 * subject), so row security and column grants apply as they do to a session client.
 */
import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { asRole } from './pglite-migrations';

export type Call = [method: string, ...args: unknown[]];

export interface PostgrestOptions {
  log?: Call[][];
  before?: (request: readonly Call[]) => Promise<void>;
  as?: { userId: string };
  /** The most rows one read returns, as PostgREST's `db-max-rows`; no cap when omitted. */
  maxRows?: number;
}

export interface PostgrestError {
  code: string;
  message: string;
  details: string | null;
  hint: string | null;
}

interface Answer {
  data: unknown;
  error: PostgrestError | null;
}

const ident = (s: string): string => {
  if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`not an identifier: ${s}`);
  return s;
};

/** A column list, each name quoted, so a column named as a keyword (`changes.where`) reads. */
const columnsOf = (list: string): string =>
  list === '*'
    ? '*'
    : list
        .split(',')
        .map((c) => `"${ident(c.trim())}"`)
        .join(', ');

/** The child rows a `select` embeds, by the foreign key that points at the table read. */
interface Embed {
  table: string;
  key: string;
  columns: string;
  where: string[];
  ordering: string[];
  limit: number | null;
}

const EMBED = /([a-z_][a-z0-9_]*)!([a-z_][a-z0-9_]*)\(([^()]*)\)/g;

/** A select list split into the table's own columns and its embeds. */
function readList(list: string): { own: string; embeds: Embed[] } {
  const embeds: Embed[] = [];
  const own = list
    .replace(EMBED, (_all, table: string, key: string, columns: string) => {
      embeds.push({
        table,
        key,
        columns: columnsOf(columns),
        where: [],
        ordering: [],
        limit: null,
      });
      return '';
    })
    .split(',')
    .filter((c) => c.trim() !== '')
    .join(',');
  return { own: embeds.length > 0 ? own : list, embeds };
}

/** A value as PostgREST puts it on the wire. */
function wire(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'bigint') return Number(v);
  return v;
}

/** A value as PostgREST hands it to Postgres: a JSON object as JSON. */
function sqlValue(v: unknown): unknown {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)
    ? JSON.stringify(v)
    : v;
}

function rowObject(row: unknown): Record<string, unknown> {
  if (row === null || typeof row !== 'object' || Array.isArray(row)) {
    throw new Error('the stand-in writes one row, given as an object');
  }
  return row as Record<string, unknown>;
}

export function postgrestOver(pg: PGlite, options: PostgrestOptions = {}): SupabaseClient {
  const capped = (limit: number | null): number | null =>
    options.maxRows === undefined ? limit : Math.min(limit ?? options.maxRows, options.maxRows);
  /** Sends one request; a database error is answered, anything else is thrown. */
  async function send(
    calls: Call[] | null,
    sql: string,
    params: unknown[],
  ): Promise<{ rows: Record<string, unknown>[] } | { error: PostgrestError }> {
    // Null for the second half of a request already logged: its count.
    if (calls !== null) {
      options.log?.push(calls);
      await options.before?.(calls);
    }
    try {
      const role = options.as === undefined ? 'service_role' : 'authenticated';
      const { rows } = await asRole(pg, role, options.as?.userId ?? null, (tx) =>
        tx.query<Record<string, unknown>>(sql, params),
      );
      return {
        rows: rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, wire(v)]))),
      };
    } catch (e) {
      const x = e as { code?: unknown; message?: unknown; detail?: unknown; hint?: unknown };
      if (typeof x.code !== 'string') throw e;
      return {
        error: {
          code: x.code,
          message: String(x.message),
          details: typeof x.detail === 'string' ? x.detail : null,
          hint: typeof x.hint === 'string' ? x.hint : null,
        },
      };
    }
  }

  function table(name: string) {
    const target = `public.${ident(name)}`;
    const calls: Call[] = [['from', name]];
    const params: unknown[] = [];
    /** The conditions being built: the request's own, or one `anyOf` branch's while it runs. */
    let where: string[] = [];
    const ordering: string[] = [];
    let limit: number | null = null;
    let offset = 0;
    let single = false;
    let exactlyOne = false;
    let reads = false;
    /** `select(…, { count: 'exact', head: true })`: the number of rows, and none of them. */
    let counts = false;
    /** `select(…, { count: 'exact' })`: the rows, and how many match the filters. */
    let countsToo = false;
    let statement = '';
    let embeds: Embed[] = [];
    const embedOf = (child: string): Embed => {
      const found = embeds.find((e) => e.table === child);
      if (!found) throw new Error(`the select embeds no ${child}`);
      return found;
    };
    /** An embed as a column of the read: its rows as a JSON array, through its named key. */
    async function embedded(e: Embed): Promise<string> {
      const { rows } = await pg.query<{ child: string; parent: string }>(
        `select c.attname as child, p.attname as parent
           from pg_catalog.pg_constraint k
           join pg_catalog.pg_attribute c on c.attrelid = k.conrelid and c.attnum = k.conkey[1]
           join pg_catalog.pg_attribute p on p.attrelid = k.confrelid and p.attnum = k.confkey[1]
          where k.contype = 'f' and k.conname = $1 and array_length(k.conkey, 1) = 1
            and k.conrelid = $2::regclass and k.confrelid = $3::regclass`,
        [e.key, `public.${e.table}`, target],
      );
      if (!rows[0]) return embeddedParent(e);
      const on = [`${e.table}.${rows[0].child} = ${name}.${rows[0].parent}`, ...e.where];
      return (
        `(select coalesce(json_agg(x), '[]'::json) from (select ${e.columns} from public.${e.table}` +
        ` where ${on.join(' and ')}` +
        (e.ordering.length > 0 ? ` order by ${e.ordering.join(', ')}` : '') +
        (e.limit === null ? '' : ` limit ${e.limit}`) +
        `) x) as "${e.table}"`
      );
    }
    /** The one row this table's named key points at, as an object. */
    async function embeddedParent(e: Embed): Promise<string> {
      const { rows } = await pg.query<{ own: string; parent: string }>(
        `select c.attname as own, p.attname as parent
           from pg_catalog.pg_constraint k
           join pg_catalog.pg_attribute c on c.attrelid = k.conrelid and c.attnum = k.conkey[1]
           join pg_catalog.pg_attribute p on p.attrelid = k.confrelid and p.attnum = k.confkey[1]
          where k.contype = 'f' and k.conname = $1 and array_length(k.conkey, 1) = 1
            and k.conrelid = $2::regclass and k.confrelid = $3::regclass`,
        [e.key, target, `public.${e.table}`],
      );
      if (!rows[0]) throw new Error(`no foreign key ${e.key} between ${e.table} and ${name}`);
      if (e.where.length > 0 || e.ordering.length > 0 || e.limit !== null)
        throw new Error('the stand-in models no filter, order or limit on an embedded parent');
      return (
        `(select row_to_json(x) from (select ${e.columns} from public.${e.table}` +
        ` where ${e.table}.${rows[0].parent} = ${name}.${rows[0].own}) x) as "${e.table}"`
      );
    }
    /** The columns a write returns (`select` after it), or null for a write that returns none. */
    let returning: string | null = null;

    const param = (v: unknown) => {
      params.push(sqlValue(v));
      return `$${params.length}`;
    };
    const whereSql = () => (where.length > 0 ? ` where ${where.join(' and ')}` : '');
    const readOnly = (method: string) => {
      if (!reads) throw new Error(`the stand-in models ${method} after a select only`);
    };

    async function answer(): Promise<Answer & { count?: number | null }> {
      if (counts) {
        const r = await send(calls, `select count(*) as n from ${target}${whereSql()}`, params);
        return 'error' in r
          ? { data: null, error: r.error, count: null }
          : { data: null, error: null, count: Number(r.rows[0]!.n) };
      }
      const columns = [statement];
      for (const e of embeds) columns.push(await embedded(e));
      const sql = reads
        ? `select ${columns.join(', ')} from ${target}${whereSql()}` +
          (ordering.length > 0 ? ` order by ${ordering.join(', ')}` : '') +
          (capped(limit) === null ? '' : ` limit ${capped(limit)}`) +
          (offset === 0 ? '' : ` offset ${offset}`)
        : `${statement}${whereSql()}${returning === null ? '' : ` returning ${returning}`}`;
      const r = await send(calls, sql, params);
      if ('error' in r) return { data: null, error: r.error };
      if (!reads && returning === null) return { data: null, error: null };
      if (countsToo && !single) {
        // PostgREST counts in the statement that reads the rows; here it is a second one, not logged.
        const n = await send(null, `select count(*) as n from ${target}${whereSql()}`, params);
        if ('error' in n) return { data: null, error: n.error };
        return { data: r.rows, error: null, count: Number(n.rows[0]!.n) };
      }
      if (!single) return { data: r.rows, error: null };
      if (r.rows.length > 1 || (exactlyOne && r.rows.length === 0)) {
        return {
          data: null,
          error: {
            code: 'PGRST116',
            message: 'JSON object requested, multiple (or no) rows returned',
            details: `Results contain ${r.rows.length} rows, application/vnd.pgrst.object+json requires 1 row`,
            hint: null,
          },
        };
      }
      return { data: r.rows[0] ?? null, error: null };
    }

    const filters = {
      eq(column: string, value: unknown) {
        calls.push(['eq', column, value]);
        where.push(`${ident(column)} = ${param(value)}`);
        return filters;
      },
      neq(column: string, value: unknown) {
        calls.push(['neq', column, value]);
        where.push(`${ident(column)} <> ${param(value)}`);
        return filters;
      },
      gte(column: string, value: unknown) {
        calls.push(['gte', column, value]);
        where.push(`${ident(column)} >= ${param(value)}`);
        return filters;
      },
      gt(column: string, value: unknown) {
        calls.push(['gt', column, value]);
        where.push(`${ident(column)} > ${param(value)}`);
        return filters;
      },
      lt(column: string, value: unknown) {
        calls.push(['lt', column, value]);
        where.push(`${ident(column)} < ${param(value)}`);
        return filters;
      },
      like(column: string, pattern: string) {
        calls.push(['like', column, pattern]);
        // Quoted, so a column named as a keyword (`changes.where`) filters.
        where.push(`"${ident(column)}" like ${param(pattern)}`);
        return filters;
      },
      /**
       * PostgREST's logic tree, `or=(…)`, built from filter calls: a row matches when it matches one
       * branch, and a branch is the conjunction of the filters its function applies. A branch may
       * call `anyOf` again, for `and(…, or(…))`. A branch that applies no filter is refused.
       */
      anyOf(branches: readonly ((f: never) => unknown)[]) {
        calls.push(['anyOf', branches.length]);
        if (branches.length === 0) throw new Error('anyOf takes at least one branch');
        const outer = where;
        const parts: string[] = [];
        try {
          for (const branch of branches) {
            where = [];
            // Each branch is handed this builder; its filter calls land in the branch's `where`.
            branch(filters as never);
            if (where.length === 0) throw new Error('an anyOf branch applied no filter');
            parts.push(`(${where.join(' and ')})`);
          }
        } finally {
          where = outer;
        }
        where.push(`(${parts.join(' or ')})`);
        return filters;
      },
      is(column: string, value: null | boolean) {
        calls.push(['is', column, value]);
        if (value !== null && typeof value !== 'boolean')
          throw new Error('is takes null or a boolean');
        where.push(`${ident(column)} is ${String(value)}`);
        return filters;
      },
      not(column: string, operator: string, value: unknown) {
        calls.push(['not', column, operator, value]);
        if (operator === 'is' && (value === null || typeof value === 'boolean')) {
          where.push(`${ident(column)} is not ${String(value)}`);
        } else if (operator === 'eq') {
          where.push(`not (${ident(column)} = ${param(value)})`);
        } else {
          throw new Error(`the stand-in does not model not.${operator}`);
        }
        return filters;
      },
      /** `filter(column, 'is' | 'not.is', null | boolean)`, PostgREST's raw operator form. */
      filter(column: string, operator: string, value: unknown) {
        calls.push(['filter', column, operator, value]);
        if (value !== null && typeof value !== 'boolean')
          throw new Error('the stand-in models filter with is / not.is only');
        if (operator === 'is') where.push(`${ident(column)} is ${String(value)}`);
        else if (operator === 'not.is') where.push(`${ident(column)} is not ${String(value)}`);
        else throw new Error(`the stand-in does not model filter ${operator}`);
        return filters;
      },
      in(column: string, values: readonly unknown[]) {
        calls.push(['in', column, values]);
        const [child, own] = column.includes('.') ? column.split('.', 2) : [null, column];
        const into = child ? embedOf(child).where : where;
        // Quoted, as in `like`.
        into.push(`"${ident(own!)}" = any(${param([...values])})`);
        return filters;
      },
      order(column: string, opts: { ascending?: boolean; referencedTable?: string } = {}) {
        calls.push(['order', column, opts]);
        readOnly('order');
        const into = opts.referencedTable ? embedOf(opts.referencedTable).ordering : ordering;
        into.push(`${ident(column)} ${opts.ascending === false ? 'desc' : 'asc'}`);
        return filters;
      },
      limit(n: number, opts: { referencedTable?: string } = {}) {
        calls.push(opts.referencedTable ? ['limit', n, opts] : ['limit', n]);
        readOnly('limit');
        if (!Number.isInteger(n) || n < 0) throw new Error('limit takes a whole number');
        if (opts.referencedTable) embedOf(opts.referencedTable).limit = n;
        else limit = n;
        return filters;
      },
      range(from: number, to: number) {
        calls.push(['range', from, to]);
        readOnly('range');
        if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from)
          throw new Error('range takes 0 <= from <= to');
        offset = from;
        limit = to - from + 1;
        return filters;
      },
      /** After a write: the written rows, `columns` of each. */
      select(list = '*') {
        calls.push(['select', list]);
        if (reads || statement === '')
          throw new Error('the stand-in models select here after a write');
        returning = columnsOf(list);
        return filters;
      },
      maybeSingle() {
        calls.push(['maybeSingle']);
        if (returning === null) readOnly('maybeSingle');
        single = true;
        return filters;
      },
      single() {
        calls.push(['single']);
        readOnly('single');
        single = true;
        exactlyOne = true;
        return filters;
      },
      then<T, E = never>(
        resolve: (v: Answer) => T | PromiseLike<T>,
        reject?: (e: unknown) => E | PromiseLike<E>,
      ): Promise<T | E> {
        return answer().then(resolve, reject);
      },
    };

    return {
      select(list = '*', opts?: { count?: string; head?: boolean }) {
        calls.push(opts === undefined ? ['select', list] : ['select', list, opts]);
        if (opts !== undefined && opts.count !== 'exact')
          throw new Error("the stand-in models select's options as { count: 'exact', head? }");
        counts = opts?.head === true;
        countsToo = opts !== undefined && !counts;
        reads = true;
        const read = readList(list);
        statement = columnsOf(read.own);
        embeds = read.embeds;
        return filters;
      },
      insert(row: unknown) {
        calls.push(['insert', row]);
        const r = rowObject(row);
        const cols = Object.keys(r);
        statement = `insert into ${target} (${columnsOf(cols.join(','))}) values (${cols.map((c) => param(r[c])).join(', ')})`;
        return filters;
      },
      upsert(row: unknown, opts: { onConflict?: string; ignoreDuplicates?: boolean } = {}) {
        calls.push(['upsert', row, opts]);
        const r = rowObject(row);
        if (opts.onConflict === undefined) throw new Error('the stand-in needs onConflict');
        const cols = Object.keys(r).map(ident);
        const conflict = columnsOf(opts.onConflict);
        const resolution = opts.ignoreDuplicates
          ? 'do nothing'
          : `do update set ${cols.map((c) => `${c} = excluded.${c}`).join(', ')}`;
        statement =
          `insert into ${target} (${cols.join(', ')}) values (${cols.map((c) => param(r[c])).join(', ')})` +
          ` on conflict (${conflict}) ${resolution}`;
        return filters;
      },
      delete() {
        calls.push(['delete']);
        statement = `delete from ${target}`;
        return filters;
      },
      update(values: unknown) {
        calls.push(['update', values]);
        const r = rowObject(values);
        const sets = Object.keys(r).map((c) => `${ident(c)} = ${param(r[c])}`);
        statement = `update ${target} set ${sets.join(', ')}`;
        return filters;
      },
    };
  }

  return {
    from: table,
    rpc(fn: string, args: Record<string, unknown> = {}) {
      const calls: Call[] = [['rpc', fn, args]];
      const params: unknown[] = [];
      const named = Object.entries(args).map(([k, v]) => {
        params.push(sqlValue(v));
        return `${ident(k)} => $${params.length}`;
      });
      const scalar = `select public.${ident(fn)}(${named.join(', ')}) as r`;
      return {
        async then<T, E = never>(
          resolve: (v: Answer) => T | PromiseLike<T>,
          reject?: (e: unknown) => E | PromiseLike<E>,
        ): Promise<T | E> {
          const { rows } = await pg.query<{ set: boolean }>(
            `select bool_or(p.proretset) as set from pg_catalog.pg_proc p
              where p.pronamespace = 'public'::regnamespace and p.proname = $1`,
            [fn],
          );
          const set = rows[0]?.set === true;
          const cap = capped(null);
          const sql = set
            ? `select * from public.${ident(fn)}(${named.join(', ')})` +
              (cap === null ? '' : ` limit ${cap}`)
            : scalar;
          return send(calls, sql, params)
            .then((r): Answer => {
              if ('error' in r) return { data: null, error: r.error };
              return { data: set ? r.rows : r.rows[0]!.r, error: null };
            })
            .then(resolve, reject);
        },
      };
    },
  } as unknown as SupabaseClient;
}
