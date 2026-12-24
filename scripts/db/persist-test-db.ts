/**
 * The local Postgres the persist tests run against (persist-edges.test.ts and
 * persist-large-result.test.ts), and the port that lets the PGlite test support work over it.
 */
import postgres from 'postgres';
import {
  requireStagedPersist,
  stagedPersistSql,
} from '../../apps/web/__tests__/helpers/staged-persist-fixture';

export type Sql = postgres.Sql;

/** PostgREST's `statement_timeout`, as production's `authenticator` has it. */
export const TIMEOUT_MS = 8_000;

/** TRIAL_RACE_DB_URL, which must name this machine; a throw when it is required and not set. */
export function localDatabaseUrl(): string | undefined {
  const url = process.env.TRIAL_RACE_DB_URL;
  if (!url && process.env.TRIAL_RACE_REQUIRED === '1') {
    throw new Error('TRIAL_RACE_REQUIRED=1 but TRIAL_RACE_DB_URL is not set');
  }
  if (url && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname)) {
    throw new Error('TRIAL_RACE_DB_URL must name a local Postgres (localhost, 127.0.0.1 or [::1])');
  }
  return url;
}

export function urlFor(base: string, database: string): string {
  const u = new URL(base);
  u.pathname = `/${database}`;
  return u.toString();
}

/**
 * A fresh database with the Supabase stand-ins, every migration, and then the approved staged-persist
 * SQL (issue #492), which is not a migration of the repository yet. Throws, naming them, when the
 * database then lacks any of its functions.
 */
export async function migrated(admin: Sql, url: string, name: string): Promise<Sql> {
  const { PLATFORM_SHIM, migrationFiles, readMigration } =
    await import('../../apps/web/__tests__/helpers/pglite-migrations');
  await admin.unsafe(`create database ${name}`);
  // One connection: the approved SQL has its own begin and commit, which postgres.js refuses on more.
  const sql = postgres(urlFor(url, name), { max: 1, onnotice: () => {} });
  const shim = PLATFORM_SHIM.replace(
    /create role (\w+)([^;]*);/g,
    (_m, role: string, opts: string) =>
      `do $r$ begin if not exists (select 1 from pg_roles where rolname = '${role}') then create role ${role}${opts}; end if; end $r$;`,
  );
  await sql.unsafe(shim).simple();
  for (const f of migrationFiles()) await sql.unsafe(readMigration(f)).simple();
  await sql.unsafe(stagedPersistSql()).simple();
  await requireStagedPersist((text) => sql.unsafe<{ proname: string }[]>(text));
  return sql;
}

/** A connection whose every statement has PostgREST's 8 s, as `authenticator` has it. */
export const underTimeout = (url: string, database: string): Sql =>
  postgres(urlFor(url, database), {
    max: 1,
    onnotice: () => {},
    connection: { statement_timeout: TIMEOUT_MS },
  });

/**
 * The PGlite port's shape over postgres.js: `query(text, params)` answering `{ rows }`. The port
 * passes jsonb as a JSON string (`$n::jsonb`, which PGlite reads as text). postgres.js serializes a
 * parameter Postgres types as jsonb with JSON.stringify, so that string would arrive as a JSON
 * string, not the array or object it holds; the cast is moved past a text parameter instead.
 */
export const asDb = (sql: Sql) =>
  ({
    query: async (text: string, params: unknown[] = []) => ({
      rows: await sql.unsafe(
        text.replace(/\$(\d+)::jsonb\b/g, '($$$1::text)::jsonb'),
        params as never[],
      ),
    }),
  }) as never;

/** One call of a port: the method, and how long it took. */
export interface Timed {
  kind: string;
  ms: number;
}

/** `port` with each call timed: every method is one request, and one or a few short statements. */
export function timed<T extends object>(port: T): { port: T; calls: Timed[] } {
  const calls: Timed[] = [];
  return {
    calls,
    port: new Proxy(port, {
      get:
        (target, key) =>
        async (...a: unknown[]) => {
          const t = performance.now();
          try {
            return await (target[key as keyof T] as (...a: unknown[]) => Promise<unknown>)(...a);
          } finally {
            calls.push({ kind: String(key), ms: performance.now() - t });
          }
        },
    }),
  };
}

/** The slowest call of `kinds` (of any, when none is named), in ms. */
export const slowest = (calls: readonly Timed[], ...kinds: string[]): number =>
  Math.round(
    Math.max(0, ...calls.filter((c) => !kinds.length || kinds.includes(c.kind)).map((c) => c.ms)),
  );
