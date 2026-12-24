import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { safeFetch, type SafeFetchOptions } from '../../safe-fetch.js';
import {
  EXTERNAL_HOSTS_AT_ONCE,
  EXTERNAL_TIMEOUT_MS,
  probeExternalLinks,
  whyNoAnswer,
  type ProbeDeps,
} from './probe.js';

interface Answer {
  status: number;
  location?: string;
}
type Answers = (url: string, method: 'HEAD' | 'GET') => Answer | Error | Promise<Answer>;

/** A fetch that answers from `answers`, and the requests it was sent. */
function fake(answers: Answers) {
  const calls: { url: string; method: string; opts: SafeFetchOptions }[] = [];
  const deps: ProbeDeps = {
    userAgent: 'Crawlmouse/2.0',
    now: () => 0,
    fetch: async (url, opts = {}) => {
      const method = opts.method ?? 'GET';
      calls.push({ url, method, opts });
      const a = await answers(url, method);
      if (a instanceof Error) throw a;
      return { status: a.status, body: '', headers: { location: a.location }, finalUrl: url };
    },
  };
  return { calls, deps, asked: () => calls.map((c) => `${c.method} ${c.url}`) };
}
const U = 'https://a.test/';
const probe1 = async (answers: Answers) => {
  const f = fake(answers);
  const outcome = (await probeExternalLinks([U], f.deps)).get(U)!;
  return { outcome, asked: f.asked(), calls: f.calls };
};
/** /0 redirects to /1, and so on, `n` times; the last answers `end`. */
const chain =
  (n: number, end = 200): Answers =>
  (url) => {
    const i = Number(new URL(url).pathname.slice(1) || 0);
    return i < n ? { status: 301, location: `/${i + 1}` } : { status: end };
  };

afterEach(() => vi.useRealTimers());

describe('each class', () => {
  it.each([
    ['ok', 200, null],
    ['ok', 204, null],
    ['broken_4xx', 404, null],
    ['broken_4xx', 410, null],
    ['broken_4xx', 429, null],
    ['broken_5xx', 500, null],
    ['broken_5xx', 503, null],
    ['not_checked', 999, 'unexpected_answer'],
    ['not_checked', 304, 'unexpected_answer'],
  ])('%s: a %i', async (result, status, why) => {
    const { outcome, asked } = await probe1(() => ({ status }));
    expect(outcome).toEqual({ result, status, redirects: 0, why });
    expect(asked).toEqual([`HEAD ${U}`]);
  });

  it.each([
    ['dns', new Error('DNS resolution failed for a.test')],
    ['timeout', new Error(`Request timed out after 5000ms: ${U}`)],
    ['timeout', new Error(`Total deadline exceeded: ${U}`)],
    ['connection', Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })],
  ])('unreachable: %s', async (why, error) => {
    const { outcome } = await probe1(() => error);
    expect(outcome).toEqual({ result: 'unreachable', status: null, redirects: 0, why });
  });

  it('ok after one redirect; a chain after two or three', async () => {
    expect((await probe1(chain(1))).outcome).toMatchObject({ result: 'ok', redirects: 1 });
    expect((await probe1(chain(2))).outcome).toMatchObject({
      result: 'redirect_chain',
      status: 200,
      redirects: 2,
    });
    expect((await probe1(chain(3))).outcome).toMatchObject({
      result: 'redirect_chain',
      status: 200,
      redirects: 3,
    });
  });

  it('follows three redirects and no more', async () => {
    const { outcome, asked } = await probe1(chain(9));
    expect(outcome).toEqual({ result: 'redirect_chain', status: 301, redirects: 4, why: null });
    expect(asked).toEqual([U, `${U}1`, `${U}2`, `${U}3`].map((u) => `HEAD ${u}`));
  });

  it('calls a loop a chain, and a chain that ends in an error the error', async () => {
    const loop = await probe1(() => ({ status: 302, location: U }));
    expect(loop.outcome).toMatchObject({ result: 'redirect_chain', status: 302, redirects: 1 });
    expect((await probe1(chain(2, 404))).outcome).toMatchObject({
      result: 'broken_4xx',
      status: 404,
      redirects: 2,
    });
  });
});

describe('the request', () => {
  it.each([405, 501, 403])('asks again with GET when HEAD answers %i', async (status) => {
    const { outcome, asked } = await probe1((_, m) => ({ status: m === 'HEAD' ? status : 200 }));
    expect(asked).toEqual([`HEAD ${U}`, `GET ${U}`]);
    expect(outcome.result).toBe('ok');
  });

  it('keeps the GET’s answer when it refuses too, and sends no GET after any other status', async () => {
    expect((await probe1(() => ({ status: 403 }))).outcome).toMatchObject({
      result: 'broken_4xx',
      status: 403,
    });
    expect((await probe1(() => ({ status: 404 }))).asked).toEqual([`HEAD ${U}`]);
  });

  it('gives each request 5 seconds, follows no redirect in the fetch and never bypasses the guard', async () => {
    const { calls } = await probe1(chain(1));
    expect(EXTERNAL_TIMEOUT_MS).toBe(5000);
    expect(calls).toHaveLength(2);
    for (const { opts } of calls) {
      expect(opts).toMatchObject({
        timeoutMs: 5000,
        totalDeadlineMs: 5000,
        followRedirects: false,
        userAgent: 'Crawlmouse/2.0',
      });
      expect(opts.bypassSsrf).toBeUndefined();
    }
  });

  it('gives up on a request that never settles', async () => {
    vi.useFakeTimers();
    const done = probe1(() => new Promise<Answer>(() => undefined));
    await vi.advanceTimersByTimeAsync(EXTERNAL_TIMEOUT_MS);
    expect((await done).outcome).toMatchObject({ result: 'unreachable', why: 'timeout' });
  });
});

describe('the SSRF guard', () => {
  const guarded = (resolver: (host: string) => string[]): ProbeDeps => ({
    userAgent: 'x',
    now: Date.now,
    fetch: (url, opts) => safeFetch(url, { ...opts, resolver: async (h) => resolver(h) }),
  });

  it('refuses a private address, named or by number: not checked, and not called broken', async () => {
    const urls = ['http://internal.test/', 'http://169.254.169.254/latest/', 'http://[::1]/'];
    const out = await probeExternalLinks(
      urls,
      guarded((h) => (h === 'internal.test' ? ['10.0.0.1'] : [h.replace(/^\[|\]$/g, '')])),
    );
    for (const u of urls)
      expect(out.get(u)).toEqual({
        result: 'not_checked',
        status: null,
        redirects: 0,
        why: 'refused_address',
      });
  });

  it('vets a redirect’s target as it vets the link: the private server is never asked', async () => {
    let asked = 0;
    const server = http.createServer((_, res) => void (asked++, res.end()));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const inside = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    try {
      const deps: ProbeDeps = {
        userAgent: 'x',
        now: Date.now,
        // The first hop is answered here; the second goes to the real, guarded fetch.
        fetch: async (url, opts) =>
          url === U
            ? { status: 302, body: '', headers: { location: inside }, finalUrl: url }
            : safeFetch(url, opts),
      };
      expect((await probeExternalLinks([U], deps)).get(U)).toEqual({
        result: 'not_checked',
        status: null,
        redirects: 1,
        why: 'refused_address',
      });
      expect(asked).toBe(0);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('reads why from the start of the message, which a URL cannot spell', () => {
    const late = (url: string) => new Error(`Total deadline exceeded: ${url}`);
    expect(whyNoAnswer(late('https://a.test/DNS%20resolution%20failed'))).toBe('timeout');
    expect(whyNoAnswer(new Error('socket hang up: Blocked connection to private'))).toBe(
      'connection',
    );
  });
});

describe('the pace', () => {
  /** Records the most requests in flight, per host and in all. */
  function watched(answers: Answers) {
    const now = new Map<string, number>();
    const most = { host: 0, all: 0 };
    const f = fake(async (url, m) => {
      const host = new URL(url).hostname;
      now.set(host, (now.get(host) ?? 0) + 1);
      most.host = Math.max(most.host, now.get(host)!);
      most.all = Math.max(
        most.all,
        [...now.values()].reduce((a, b) => a + b, 0),
      );
      await new Promise((r) => setTimeout(r, 2));
      now.set(host, now.get(host)! - 1);
      return answers(url, m) as Answer;
    });
    return { ...f, most };
  }

  it('has one request at a time in flight to a host, redirects from other hosts included', async () => {
    // 12 hosts of 3 links, each link redirecting to the one shared host.
    const urls = Array.from({ length: 36 }, (_, i) => `https://h${i % 12}.test/${i}`);
    const w = watched((url) =>
      new URL(url).hostname === 'shared.test'
        ? { status: 200 }
        : { status: 301, location: `https://shared.test/${new URL(url).pathname}` },
    );
    const out = await probeExternalLinks(urls, w.deps);
    expect(out.size).toBe(36);
    expect(w.calls).toHaveLength(72);
    expect(w.most.host).toBe(1);
    expect(w.most.all).toBeGreaterThan(1);
    expect(w.most.all).toBeLessThanOrEqual(EXTERNAL_HOSTS_AT_ONCE);
  });

  it('starts no URL at or after the stop, and leaves it out of the answer', async () => {
    let t = 0;
    const f = fake(() => ({ status: 200 }));
    const urls = [1, 2, 3].map((n) => `${U}${n}`);
    const out = await probeExternalLinks(urls, { ...f.deps, now: () => t++ }, 2);
    expect([...out.keys()]).toEqual(urls.slice(0, 2));
  });
});
