import net from 'node:net';
import postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import {
  PROBE_DELAYS_MS,
  connectionLevelFailure,
  openReady,
  readOnlyApi,
  type Db,
  type Row,
} from './db';
import { runSqlFile } from './run-sql-file';

/** A fetch stand-in that records the request and answers with the given status and body. */
function fakeFetch(status: number, body: string) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(body, { status });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe('readOnlyApi', () => {
  it('posts the query to the read-only endpoint with the token, and returns the rows', async () => {
    const rows = [{ version: '1', statements: ['a', 'b'] }];
    const f = fakeFetch(201, JSON.stringify(rows));
    const db = readOnlyApi('abcdefghijklmnopqrst', 'tok', f.impl);
    expect(await db.query('select 1')).toEqual(rows);
    expect(f.calls[0]!.url).toBe(
      'https://api.supabase.com/v1/projects/abcdefghijklmnopqrst/database/query/read-only',
    );
    expect(f.calls[0]!.init.method).toBe('POST');
    expect((f.calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer tok');
    expect(JSON.parse(f.calls[0]!.init.body as string)).toEqual({ query: 'select 1' });
  });

  it('fails with the status on an error response', async () => {
    const db = readOnlyApi('abcdefghijklmnopqrst', 'tok', fakeFetch(403, 'forbidden').impl);
    await expect(db.query('select 1')).rejects.toThrow(/HTTP 403 forbidden/);
  });

  it('refuses parameters, writes and transactions', async () => {
    const db = readOnlyApi('abcdefghijklmnopqrst', 'tok', fakeFetch(201, '[]').impl);
    await expect(db.query('select $1', [1])).rejects.toThrow(/takes no parameters/);
    await expect(db.exec('select 1')).rejects.toThrow(/cannot write/);
    await expect(db.transaction(async () => 1)).rejects.toThrow(/cannot write/);
  });
});

/** One protocol message: a type byte, its length, its body. */
const message = (type: string, body: Buffer) => {
  const head = Buffer.alloc(5);
  head.write(type, 0);
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
};
const READY = message('Z', Buffer.from('I'));

/**
 * A local socket that speaks enough of the Postgres protocol for postgres.js to connect (trust
 * authentication, then ready), and then does `onQuery` with the first query it is sent. No database
 * is involved: it is the shape of postgres.js's own errors that is under test.
 */
async function wireServer(onQuery: (socket: net.Socket, data: Buffer) => void) {
  const server = net.createServer((socket) => {
    let started = false;
    socket.on('data', (data: Buffer) => {
      if (started) return onQuery(socket, data);
      started = true;
      socket.write(Buffer.concat([message('R', Buffer.from([0, 0, 0, 0])), READY]));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  return { port, close: () => new Promise((resolve) => server.close(resolve)) };
}

/** The error postgres.js gives for `select 1` against that socket. */
async function errorOf(port: number): Promise<unknown> {
  const sql = postgres(`postgres://u:p@127.0.0.1:${port}/d`, {
    max: 1,
    connect_timeout: 2,
    // Its type query would be the first query, and a close during it makes postgres.js reconnect.
    fetch_types: false,
    onnotice: () => {},
  });
  try {
    await sql.unsafe('select 1');
    return null;
  } catch (err) {
    return err;
  } finally {
    await sql.end({ timeout: 1 });
  }
}

describe('connectionLevelFailure, on the errors postgres.js raises', () => {
  it.each([
    [
      'the server closes the connection after the query is sent',
      (s: net.Socket) => s.destroy(),
      'CONNECTION_CLOSED',
    ],
    ['the server ends the connection', (s: net.Socket) => s.end(), 'CONNECTION_CLOSED'],
    ['the server resets the connection', (s: net.Socket) => s.resetAndDestroy(), 'ECONNRESET'],
  ])('is true when %s', async (_label, onQuery, code) => {
    const server = await wireServer(onQuery);
    const err = await errorOf(server.port);
    await server.close();
    expect((err as { code?: string }).code).toBe(code);
    expect(connectionLevelFailure(err)).toBe(true);
  });

  it('is true when nothing listens on the port', async () => {
    const server = await wireServer(() => {});
    const { port } = server;
    await server.close();
    const err = await errorOf(port);
    expect((err as { code?: string }).code).toBe('ECONNREFUSED');
    expect(connectionLevelFailure(err)).toBe(true);
  });

  it('is true for a query after the connection was ended', async () => {
    const sql = postgres('postgres://u:p@127.0.0.1:1/d', { max: 1, onnotice: () => {} });
    await sql.end();
    const err = await sql.unsafe('select 1').catch((e: unknown) => e);
    expect((err as { code?: string }).code).toBe('CONNECTION_ENDED');
    expect(connectionLevelFailure(err)).toBe(true);
  });

  it('is false for an error the server answers with, which a retry would only repeat', async () => {
    const server = await wireServer((s) =>
      s.write(
        Buffer.concat([
          message('E', Buffer.from('SERROR\0C42P01\0Mrelation "nope" does not exist\0\0')),
          READY,
        ]),
      ),
    );
    const err = await errorOf(server.port);
    await server.close();
    expect((err as { code?: string }).code).toBe('42P01');
    expect(connectionLevelFailure(err)).toBe(false);
  });

  it.each([
    ['EPIPE', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }), true],
    [
      'CONNECT_TIMEOUT',
      Object.assign(new Error('write CONNECT_TIMEOUT x:5432'), { code: 'CONNECT_TIMEOUT' }),
      true,
    ],
    [
      'CONNECTION_DESTROYED',
      Object.assign(new Error('write CONNECTION_DESTROYED x:5432'), {
        code: 'CONNECTION_DESTROYED',
      }),
      true,
    ],
    ['a plain error', new Error('the checks fail'), false],
    ['a string naming a code', 'CONNECTION_CLOSED', false],
  ])('%s: %s', (_label, err, expected) => {
    expect(connectionLevelFailure(err)).toBe(expected);
  });
});

describe('runSqlFile, on a pool of several connections (the race tests)', () => {
  const FILE = 'begin; select 1; commit;';
  /** Answers a simple query as Postgres does FILE or `select 1`: a command tag a statement, then ready. */
  const answerFile = (s: net.Socket, data: Buffer) => {
    if (data[0] !== 'Q'.charCodeAt(0)) return; // the goodbye when the pool ends
    const tags = data.includes('begin') ? ['BEGIN', 'SELECT 1', 'COMMIT'] : ['SELECT 1'];
    s.write(Buffer.concat([...tags.map((tag) => message('C', Buffer.from(`${tag}\0`))), READY]));
  };

  async function onPool<T>(run: (sql: postgres.Sql) => Promise<T>): Promise<T> {
    const server = await wireServer(answerFile);
    const sql = postgres(`postgres://u:p@127.0.0.1:${server.port}/d`, {
      max: 2,
      connect_timeout: 2,
      fetch_types: false,
      onnotice: () => {},
    });
    try {
      // The race tests run the platform stand-ins on the pool first, so a connection is open. (With
      // fetch_types off, postgres.js never answers a reserve that has to open the first one.)
      await sql.unsafe('select 1').simple();
      return await run(sql);
    } finally {
      await sql.end({ timeout: 1 });
      await server.close();
    }
  }

  it('postgres.js refuses a file with its own begin and commit when it is sent to the pool', async () => {
    const err = await onPool((sql) =>
      sql
        .unsafe(FILE)
        .simple()
        .catch((e: unknown) => e),
    );
    expect((err as { code?: string }).code).toBe('UNSAFE_TRANSACTION');
  });

  it('runs that file, and gives the connection back: more files than the pool has connections', async () => {
    await onPool(async (sql) => {
      for (let i = 0; i < 5; i++) await runSqlFile(sql, FILE);
    });
  });
});

describe('openReady probes a new connection before it is used', () => {
  const closedError = () =>
    Object.assign(new Error('write CONNECTION_CLOSED aws-2-us-east-1.pooler.supabase.com:5432'), {
      code: 'CONNECTION_CLOSED',
    });

  /** Connections whose probe fails with `failure(n)` for the n-th opened while it returns one. */
  function opener(failure: (n: number) => unknown) {
    const record = {
      opened: 0,
      closed: [] as number[],
      texts: [] as string[],
      slept: [] as number[],
    };
    const open = (): Db => {
      const n = ++record.opened;
      return {
        async query<T extends Row>(text: string) {
          record.texts.push(text);
          const err = failure(n);
          if (err) throw err;
          return [{ '?column?': 1 }] as unknown as T[];
        },
        exec: async () => {},
        transaction: async () => {
          throw new Error('not used');
        },
        close: async () => {
          record.closed.push(n);
        },
      };
    };
    const sleep = async (ms: number) => {
      record.slept.push(ms);
    };
    return { open, record, sleep };
  }

  it('waits, probes once and returns the connection when it answers', async () => {
    const { open, record, sleep } = opener(() => null);
    const db = await openReady(open, { sleep, log: () => {} });
    expect(record).toEqual({ opened: 1, closed: [], texts: ['select 1'], slept: [500] });
    await db.close();
    expect(record.closed).toEqual([1]);
  });

  it('opens a new connection for each try, closing each refused one, and returns the first that answers', async () => {
    const { open, record, sleep } = opener((n) => (n <= 5 ? closedError() : null));
    const logged: string[] = [];
    await openReady(open, { sleep, log: (l) => logged.push(l) });
    expect(record.opened).toBe(6);
    expect(record.closed).toEqual([1, 2, 3, 4, 5]);
    expect(record.texts).toEqual(Array(6).fill('select 1'));
    expect(record.slept).toEqual(PROBE_DELAYS_MS);
    expect(logged.slice(0, 5)).toEqual(
      [1, 2, 3, 4, 5].map(
        (n) =>
          `a new connection was refused on try ${n} of 6: write CONNECTION_CLOSED aws-2-us-east-1.pooler.supabase.com:5432`,
      ),
    );
    expect(logged.slice(5)).toEqual([
      'a new connection answered on try 6 of 6; refused before: try 1 after 500 ms: write CONNECTION_CLOSED aws-2-us-east-1.pooler.supabase.com:5432; try 2 after 1000 ms: write CONNECTION_CLOSED aws-2-us-east-1.pooler.supabase.com:5432; try 3 after 2000 ms: write CONNECTION_CLOSED aws-2-us-east-1.pooler.supabase.com:5432; try 4 after 4000 ms: write CONNECTION_CLOSED aws-2-us-east-1.pooler.supabase.com:5432; try 5 after 4000 ms: write CONNECTION_CLOSED aws-2-us-east-1.pooler.supabase.com:5432',
    ]);
  });

  it('waits 0.5, 1, 2, 4, 4 and 4 seconds, 15.5 in all, over six tries', () => {
    expect(PROBE_DELAYS_MS).toEqual([500, 1000, 2000, 4000, 4000, 4000]);
    expect(PROBE_DELAYS_MS.reduce((a, b) => a + b, 0)).toBe(15_500);
  });

  it('fails after the last try, listing every attempt', async () => {
    const { open, record, sleep } = opener(() => closedError());
    const failure = openReady(open, { sleep, log: () => {} });
    await expect(failure).rejects.toThrow(
      /^no usable connection after 6 tries over 15\.5 s: try 1 after 500 ms: write CONNECTION_CLOSED .*; try 6 after 4000 ms: write CONNECTION_CLOSED aws-2-us-east-1\.pooler\.supabase\.com:5432$/,
    );
    expect(record.opened).toBe(6);
    expect(record.closed).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('does not retry an error that is not the connection, and closes that connection', async () => {
    const denied = Object.assign(new Error('password authentication failed'), { code: '28P01' });
    const { open, record, sleep } = opener(() => denied);
    await expect(openReady(open, { sleep, log: () => {} })).rejects.toBe(denied);
    expect(record.opened).toBe(1);
    expect(record.closed).toEqual([1]);
  });
});
