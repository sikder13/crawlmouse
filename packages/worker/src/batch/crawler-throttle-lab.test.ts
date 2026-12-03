/**
 * The crawler-throttle lab (fixtures/qa-lab/api/crawler-throttle.mjs) against this worker's real
 * identities: its rule served over loopback, a crawl batch and then an access batch run through one
 * worker's politeness state, as one check runs them. The crawl finishes; the crawler tests end partial.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  answer,
  CRAWL_USER_AGENT as LAB_CRAWL_USER_AGENT,
  // @ts-expect-error a plain .mjs served by Vercel as it is, with no declaration file
} from '../../../../fixtures/qa-lab/api/crawler-throttle.mjs';
import { createFetcher } from '../fetch/fetcher.js';
import { CANARY, CONTROL, CRAWL, CRAWLERS, TAG } from '../identities.js';
import { Sites } from '../politeness/sites.js';
import { InstantClock } from '../test-support/clock.js';
import { startServer, type FixtureServer } from '../test-support/http.js';
import type { BatchRequest } from './request.js';
import { runBatch, type BatchResult } from './run.js';
import { RobotsCache } from './site-rules.js';

const ROOT = join(__dirname, '..', '..', '..', '..', 'fixtures', 'qa-lab', 'sites', 'slow');
const listed = (dir = ROOT): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listed(join(dir, e.name)) : [relative(ROOT, join(dir, e.name))],
  );
const files = listed();
const read = (f: string) => readFileSync(join(ROOT, f), 'utf8');
const lab = (path: string, ua: string | undefined) => answer(path, ua, { files, read });
const PAGES = files
  .filter((f) => f.endsWith('.html'))
  .map((f) => `/${f.replace(/index\.html$/, '')}`)
  .sort();

const CHECK = '00000000-0000-4000-8000-0000000000c7';
const SITE_ID = '00000000-0000-4000-8000-0000000000a7';
const budget = { max_requests: 1000, max_bytes: 50_000_000, max_seconds: 1800 };

describe('the lab answers by the worker’s real user agents', () => {
  it('names the crawl’s user agent exactly as the worker sends it', () => {
    expect(LAB_CRAWL_USER_AGENT).toBe(CRAWL.userAgent);
  });

  it('answers the crawl, and refuses the tag, every tagged crawler, the canary and the control', () => {
    expect(PAGES.length).toBeGreaterThan(3);
    const refused = [TAG, ...CRAWLERS.map((c) => c.userAgent), CANARY.userAgent, CONTROL.userAgent];
    // the crawler tests name Crawlmouse: that is what let them through before
    expect(CRAWLERS.every((c) => c.userAgent.includes('Crawlmouse'))).toBe(true);
    for (const p of PAGES) {
      expect(lab(p, CRAWL.userAgent).status, p).toBe(200);
      for (const ua of refused) expect(lab(p, ua).status, `${ua} ${p}`).toBe(429);
    }
  });
});

describe('one check through the lab: the crawl finishes, the crawler tests do not', () => {
  let server: FixtureServer;
  let crawl: BatchResult & { kind: 'crawl' };
  let access: BatchResult & { kind: 'access' };
  /** The next check's crawl, a minute later in the same worker, while the tests' stop is in force. */
  let recheck: BatchResult & { kind: 'crawl' };

  beforeAll(async () => {
    server = await startServer((req, res) => {
      const out = lab(new URL(req.url ?? '/', 'http://x').pathname, req.headers['user-agent']);
      res.statusCode = out.status;
      res.setHeader('content-type', out.type);
      for (const [k, v] of Object.entries(out.headers as Record<string, string>))
        res.setHeader(k, v);
      res.end(out.body);
    });
    // One worker's state across both batches, as when a check's batches reach the same process.
    const clock = new InstantClock();
    const deps = {
      clock,
      sites: new Sites(clock),
      fetcher: createFetcher(clock, { bypassSsrf: true }),
      robotsCache: new RobotsCache(clock),
    };
    const base: Omit<BatchRequest, 'kind'> = {
      check_id: CHECK,
      site_id: SITE_ID,
      batch: 1,
      nonce: 'n'.repeat(16),
      jwt: 'x',
      budget,
    } as never;
    const c = await runBatch(
      { ...base, kind: 'crawl', urls: PAGES.map((p) => `${server.base}${p}`) } as BatchRequest,
      deps,
    );
    const a = await runBatch(
      {
        ...base,
        batch: 2,
        kind: 'access',
        pages: PAGES.map((p) => ({ url: `${server.base}${p}`, template_key: p })),
      } as BatchRequest,
      deps,
    );
    clock.advance(60_000);
    const r = await runBatch(
      {
        ...base,
        check_id: '00000000-0000-4000-8000-0000000000c8',
        kind: 'crawl',
        urls: PAGES.map((p) => `${server.base}${p}`),
      } as BatchRequest,
      deps,
    );
    if (c.kind !== 'crawl' || a.kind !== 'access' || r.kind !== 'crawl')
      throw new Error('unexpected batch kinds');
    crawl = c;
    access = a;
    recheck = r;
  });
  afterAll(async () => server?.close());

  // Q1's break R3b: the crawler tests' stop held the whole site for ten minutes, so a re-check within
  // them read nothing and failed "We could not read this site". The stop is now the tests' own.
  it('the next check’s crawl, within the tests’ stop, reads every page: the stop is not the crawl’s', () => {
    expect(recheck.partial).toBeNull();
    expect(recheck.pages.map((p) => [p.outcome, p.status_code])).toEqual(
      recheck.pages.map(() => ['fetched', 200]),
    );
    expect(recheck.pages.length).toBeGreaterThanOrEqual(PAGES.length);
  });

  it('the crawl batch reads every page with 200 and ends with no partial reason', () => {
    expect(crawl.partial).toBeNull();
    // The batch is the lab's pages; a page each, every one fetched with 200.
    expect(crawl.pages.map((p) => [p.outcome, p.status_code])).toEqual(
      crawl.pages.map(() => ['fetched', 200]),
    );
    expect(crawl.pages.length).toBeGreaterThanOrEqual(PAGES.length);
  });

  it('the access batch ends partial, stopped by the site, with no crawler measured', () => {
    // The control's 429s alone stop the site (STOP_AFTER_429S, each 429 waited out and retried), so no
    // row is measured. That is so under the old name match too: the test above is the one that tells
    // the two rules apart.
    expect(access.partial).toEqual({ reasons: ['site_stopped'] });
    expect(access.access_tests.length).toBeGreaterThan(0);
    expect(new Set(access.access_tests.map((t) => t.verdict))).toEqual(new Set(['not_measured']));
    const pageRequests = server.requests.filter(
      (r) =>
        r.headers['user-agent'] !== CRAWL.userAgent &&
        PAGES.includes(new URL(r.url, 'http://x').pathname),
    );
    for (const r of pageRequests)
      expect(lab(new URL(r.url, 'http://x').pathname, r.headers['user-agent']).status, r.url).toBe(
        429,
      );
  });
});
