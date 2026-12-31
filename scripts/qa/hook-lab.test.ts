import { readFileSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import handler, {
  answer,
  HOST,
  MAX_BODY_BYTES,
  // @ts-expect-error a plain .mjs served by Vercel as it is, with no declaration file
} from '../../fixtures/qa-lab/api/hook.mjs';
// @ts-expect-error a plain .mjs served by Vercel as it is, with no declaration file
import { answer as denseAnswer, HOST as DENSE_HOST } from '../../fixtures/qa-lab/api/dense.mjs';

// Not a secret: a made-up value of 32 characters.
const TOKEN = 'fake-token-for-tests-0123456789a';
const WRONG = 'fake-token-for-tests-0123456789b';
const NOT_FOUND = denseAnswer({ host: DENSE_HOST, path: '/no-such-page' }) as { body: string };

type Reply = { status: number; headers: Record<string, unknown>; body: string };
type Sent = {
  method?: string;
  query?: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
};

let server: Server;
const log = vi.spyOn(console, 'log');

// A real server, so the body arrives as a stream and the headers as Node reads them.
beforeAll(async () => {
  server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
});
afterAll(() => new Promise((done) => server.close(done)));

beforeEach(() => {
  log.mockReset();
  vi.stubEnv('LAB_WEBHOOK_RECEIVER_TOKEN', TOKEN);
});
afterEach(() => vi.unstubAllEnvs());

/** Asks for `path` on the lab host as Vercel hands it to the function: `/api/hook?path=<path>`. */
const send = (path: string, { method = 'POST', query = '', headers = {}, body }: Sent = {}) =>
  new Promise<Reply>((resolve, reject) => {
    const req = request(
      {
        port: (server.address() as AddressInfo).port,
        host: '127.0.0.1',
        method,
        path: `/api/hook?path=${path}${query}`,
        headers: { host: HOST, ...headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode!,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
    );
    req.on('error', reject);
    req.end(body);
  });

/** The one line logged, read back as a test would read it from the function's log. */
const logged = () => {
  expect(log).toHaveBeenCalledTimes(1);
  expect(log.mock.calls[0]).toHaveLength(1);
  const line = log.mock.calls[0]![0] as string;
  expect(line).not.toContain('\n');
  expect(line).not.toContain(TOKEN);
  expect(line.startsWith('LABHOOK ')).toBe(true);
  return JSON.parse(line.slice('LABHOOK '.length)) as Record<string, unknown>;
};

const expectCommonHeaders = (res: Reply) => {
  expect(res.headers['cache-control']).toBe('no-store');
  expect(res.headers['x-robots-tag']).toBe('noindex');
};

const expectNotFound = (res: Reply) => {
  expect(res.status).toBe(404);
  expect(res.body).toBe(NOT_FOUND.body);
  expectCommonHeaders(res);
  expect(log).not.toHaveBeenCalled();
};

describe('webhook receiver lab', () => {
  it('logs a delivery as one line, with the raw body and only the allowed headers', async () => {
    // Spacing, a line break and a non-ASCII letter: a parsed and rewritten body would lose the first two.
    const body = '{ "event":  "alert",\n  "site": "café.example" }';
    const before = Date.now();
    const res = await send(`/in/${TOKEN}`, {
      body,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Crawlmouse-Webhook/1',
        'X-Crawlmouse-Signature': 'v1=abc',
        'X-Crawlmouse-Timestamp': '1767157200',
        Authorization: 'Bearer nothing',
        Cookie: 'a=b',
        'X-Forwarded-For': '203.0.113.7',
        'X-Crawlmouse': 'no trailing part',
      },
    });
    expect(res.status).toBe(200);
    expect(res.body).toBe('{"ok":true}');
    expect(res.headers['content-type']).toContain('application/json');
    expectCommonHeaders(res);

    const { at, ...rest } = logged();
    expect(rest).toEqual({
      path: '/in',
      fail: null,
      headers: {
        'content-type': 'application/json',
        'user-agent': 'Crawlmouse-Webhook/1',
        'x-crawlmouse-signature': 'v1=abc',
        'x-crawlmouse-timestamp': '1767157200',
      },
      body,
    });
    expect(new Date(at as string).toISOString()).toBe(at);
    expect(Date.parse(at as string)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(at as string)).toBeLessThanOrEqual(Date.now());
  });

  it('logs the delivery and answers the status that ?fail names', async () => {
    for (const status of [400, 404, 410, 429, 500, 502, 503]) {
      log.mockClear();
      const res = await send(`/in/${TOKEN}`, { query: `&fail=${status}`, body: 'x' });
      expect(res.status).toBe(status);
      expect(JSON.parse(res.body)).toEqual({ ok: false, fail: status });
      expectCommonHeaders(res);
      expect(logged()).toMatchObject({ fail: status, body: 'x' });
    }
  });

  it('ignores any other fail value', async () => {
    for (const value of ['', '200', '418', '504', '0500', '500.0', '%20500', 'yes']) {
      log.mockClear();
      const res = await send(`/in/${TOKEN}`, { query: `&fail=${value}`, body: 'x' });
      expect(res.status, value).toBe(200);
      expect(logged().fail, value).toBeNull();
    }
  });

  it('answers 404 and logs nothing for a wrong or missing token, whatever the method', async () => {
    for (const path of [
      `/in/${WRONG}`,
      `/in/${TOKEN}x`,
      `/in/${TOKEN.slice(0, -1)}`,
      '/in/',
      '/in',
      '/',
    ])
      for (const method of ['POST', 'GET', 'PUT'])
        expectNotFound(await send(path, { method, query: '&fail=500' }));
    expectNotFound(await send(`/in/${WRONG}`, { body: Buffer.alloc(MAX_BODY_BYTES + 1, 'a') }));
  });

  it('answers 404 to everything while the configured token is unset, empty or short', async () => {
    vi.stubEnv('LAB_WEBHOOK_RECEIVER_TOKEN', undefined);
    for (const path of [`/in/${TOKEN}`, '/in/undefined', '/in/']) expectNotFound(await send(path));
    vi.stubEnv('LAB_WEBHOOK_RECEIVER_TOKEN', '');
    expectNotFound(await send('/in/'));
    vi.stubEnv('LAB_WEBHOOK_RECEIVER_TOKEN', TOKEN.slice(0, 23));
    expectNotFound(await send(`/in/${TOKEN.slice(0, 23)}`));
    // One character more is long enough.
    vi.stubEnv('LAB_WEBHOOK_RECEIVER_TOKEN', TOKEN.slice(0, 24));
    expect((await send(`/in/${TOKEN.slice(0, 24)}`)).status).toBe(200);
  });

  it('takes a body of 256 KB and answers 413 to one byte more, logging nothing', async () => {
    const full = await send(`/in/${TOKEN}`, { body: Buffer.alloc(256 * 1024, 'a') });
    expect(full.status).toBe(200);
    expect(logged().body).toHaveLength(256 * 1024);

    log.mockClear();
    for (const size of [256 * 1024 + 1, 2 * 1024 * 1024]) {
      const res = await send(`/in/${TOKEN}`, { body: Buffer.alloc(size, 'a') });
      expect(res.status).toBe(413);
      expectCommonHeaders(res);
    }
    expect(log).not.toHaveBeenCalled();
  });

  it('answers 405 to another method or path that carries the token', async () => {
    const calls: [string, string][] = [
      ['GET', `/in/${TOKEN}`],
      ['HEAD', `/in/${TOKEN}`],
      ['PUT', `/in/${TOKEN}`],
      ['POST', `/out/${TOKEN}`],
      ['POST', `/in/${TOKEN}/`],
      ['POST', `/in/${TOKEN}/more`],
    ];
    for (const [method, path] of calls) {
      const res = await send(path, { method, query: '&fail=500' });
      expect(res.status, `${method} ${path}`).toBe(405);
      expect(res.headers.allow).toBe('POST');
      expectCommonHeaders(res);
    }
    expect(log).not.toHaveBeenCalled();
  });

  it('answers only on its own host, read from x-forwarded-host when host is another', async () => {
    const path = `/in/${TOKEN}`;
    expectNotFound(await send(path, { headers: { host: 'healthy.lab.crawlmouse.com' } }));
    const forwarded = { host: 'internal.test', 'x-forwarded-host': HOST };
    expect((await send(path, { headers: forwarded })).status).toBe(200);
  });

  it('keeps the token out of what the pure answer returns', () => {
    const out = answer({
      host: HOST,
      method: 'POST',
      path: `/in/${TOKEN}`,
      fail: null,
      headers: {},
      body: '',
      token: TOKEN,
      now: Date.UTC(2026, 11, 31, 5),
    });
    expect(out.line).toBe(
      'LABHOOK {"at":"2026-12-31T05:00:00.000Z","path":"/in","fail":null,"headers":{},"body":""}',
    );
    expect(JSON.stringify(out)).not.toContain(TOKEN);
  });

  it('is routed by its host in the generated vercel.json', () => {
    expect(HOST).toBe('hook.lab.crawlmouse.com');
    const config = JSON.parse(
      readFileSync(new URL('../../fixtures/qa-lab/vercel.json', import.meta.url), 'utf8'),
    );
    expect(config.functions['api/hook.mjs']).toEqual({ maxDuration: 10 });
    const route = {
      src: '/(.*)',
      has: [{ type: 'host', value: 'hook.lab.crawlmouse.com' }],
      dest: '/api/hook?path=/$1',
    };
    expect(config.routes).toContainEqual(route);
    // The last route answers 404 to any host not routed before it.
    expect(config.routes.at(-1)).toEqual({ src: '/(.*)', status: 404, dest: '/404.html' });
  });
});
