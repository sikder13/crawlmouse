import postgres from 'postgres';

export type Row = Record<string, unknown>;

/**
 * The one database surface the scripts use. `query` takes bound parameters; `exec` runs a whole
 * script as one simple-protocol query (a migration or rollback file's bytes); `transaction` runs a
 * function inside BEGIN/COMMIT and rolls back on a throw.
 */
export interface Db {
  query<T extends Row = Row>(text: string, params?: readonly unknown[]): Promise<T[]>;
  exec(text: string): Promise<void>;
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

type Sql = postgres.Sql | postgres.TransactionSql;

function wrap(sql: Sql, close: () => Promise<void>): Db {
  return {
    async query<T extends Row>(text: string, params: readonly unknown[] = []) {
      return (await sql.unsafe(
        text,
        params as postgres.ParameterOrJSON<never>[],
      )) as unknown as T[];
    },
    async exec(text: string) {
      await sql.unsafe(text).simple();
    },
    async transaction<T>(fn: (tx: Db) => Promise<T>) {
      if (!('begin' in sql)) throw new Error('nested transactions are not used by these scripts');
      return (await sql.begin((tx) => fn(wrap(tx, async () => {})))) as T;
    },
    close,
  };
}

/**
 * A direct connection. The URL comes from the caller and is never logged here; TLS follows its
 * `sslmode` parameter (supabase-api.ts builds pooler URLs with `sslmode=require`). `recycle: false`
 * keeps the connection open until `close`, for a session lock.
 */
export function connect(url: string, { recycle = true } = {}): Db {
  const sql = postgres(url, {
    max: 1,
    // postgres.js closes a connection after a random 30 to 60 minutes by default; one that holds a
    // session lock must not be closed under it.
    ...(recycle ? {} : { max_lifetime: null }),
    onnotice: () => {},
    connection: { application_name: 'crawlmouse-db-ops' },
  });
  return wrap(sql, () => sql.end({ timeout: 5 }));
}

export const MANAGEMENT_API = 'https://api.supabase.com';

/**
 * Reads through the Management API's read-only endpoint, which runs as `supabase_read_only_user`.
 * It takes no parameters and cannot write, so it serves the checks and the fingerprint on a target
 * whose database password the caller does not hold.
 */
export function readOnlyApi(ref: string, token: string, fetchImpl: typeof fetch = fetch): Db {
  const refuse = () => {
    throw new Error('the read-only Management API connection cannot write');
  };
  return {
    async query<T extends Row>(text: string, params: readonly unknown[] = []) {
      if (params.length > 0) throw new Error('the read-only Management API takes no parameters');
      const res = await fetchImpl(`${MANAGEMENT_API}/v1/projects/${ref}/database/query/read-only`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ query: text }),
      });
      if (!res.ok) {
        throw new Error(`read-only query on ${ref} failed: HTTP ${res.status} ${await res.text()}`);
      }
      return (await res.json()) as T[];
    },
    exec: async () => refuse(),
    transaction: async () => refuse(),
    close: async () => {},
  };
}

/**
 * Error codes for a connection that failed, rather than a statement: postgres.js's own (its
 * `Errors.connection` in src/errors.js) and the socket's. A statement that fails with one of these
 * may or may not have run; a server error (a SQLSTATE such as 42P01) means it ran and failed.
 */
export const CONNECTION_LEVEL_CODES = [
  'CONNECTION_CLOSED',
  'CONNECTION_ENDED',
  'CONNECTION_DESTROYED',
  'CONNECT_TIMEOUT',
  'ECONNRESET',
  'EPIPE',
  'ECONNREFUSED',
] as const;

const CONNECTION_LEVEL = new RegExp(`\\b(${CONNECTION_LEVEL_CODES.join('|')})\\b`);

export function connectionLevelFailure(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const code = (err as { code?: unknown }).code;
  if (typeof code === 'string') return (CONNECTION_LEVEL_CODES as readonly string[]).includes(code);
  return CONNECTION_LEVEL.test(err.message);
}

/** The wait before each try of `openReady`: six tries, 15.5 s of waiting in all. */
export const PROBE_DELAYS_MS: readonly number[] = [500, 1000, 2000, 4000, 4000, 4000];

const sleepMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * A connection that has answered `select 1`. The pooler can refuse or drop a session for a moment
 * after `supabase db push` returns (run 47548909841: a connection opened after the push failed with
 * `write CONNECTION_CLOSED`), so each try waits, opens a new connection and probes it; a try that
 * fails at the connection level is closed and the next one opened. Only the probe is ever retried:
 * the caller's statements run on the connection returned, once. Any other error is thrown at once.
 */
export async function openReady(
  open: () => Db,
  {
    delaysMs = PROBE_DELAYS_MS,
    sleep = sleepMs,
    log = console.log,
  }: {
    delaysMs?: readonly number[];
    sleep?: (ms: number) => Promise<void>;
    log?: (line: string) => void;
  } = {},
): Promise<Db> {
  const refused: string[] = [];
  for (const [i, ms] of delaysMs.entries()) {
    await sleep(ms);
    const db = open();
    try {
      await db.query('select 1');
    } catch (err) {
      await db.close().catch(() => {});
      if (!connectionLevelFailure(err)) throw err;
      refused.push(`try ${i + 1} after ${ms} ms: ${(err as Error).message}`);
      // One line per refusal as it happens, so a close is visible in the job log while the step waits.
      log(
        `a new connection was refused on try ${i + 1} of ${delaysMs.length}: ${(err as Error).message}`,
      );
      continue;
    }
    if (refused.length > 0) {
      log(
        `a new connection answered on try ${i + 1} of ${delaysMs.length}; refused before: ${refused.join('; ')}`,
      );
    }
    return db;
  }
  const total = delaysMs.reduce((a, b) => a + b, 0) / 1000;
  throw new Error(
    `no usable connection after ${delaysMs.length} tries over ${total} s: ${refused.join('; ')}`,
  );
}
