import http from 'node:http';
import { DeclarationCache } from '../batch/declarations.js';
import { runBatch } from '../batch/run.js';
import { MAX_URLS_PER_BATCH, type BatchRequest } from '../batch/request.js';
import { RobotsCache } from '../batch/site-rules.js';
import { systemClock } from '../clock.js';
import { createFetcher, type Fetcher } from '../fetch/fetcher.js';
import { Sites } from '../politeness/sites.js';
import { startServer } from './http.js';

/**
 * How long a crawl takes at the limiter's pace, in real time over real sockets: a measurement run by
 * hand, not a test. Each site is crawled from its home page through the links it serves, in batches
 * as the pipeline posts them, with one Sites for the whole crawl. The sites are crawled at once, each
 * with a limiter of its own. Name sites to measure only those:
 *
 *   pnpm --filter @crawlmouse/worker exec tsx src/test-support/measure-pace.ts [site ...]
 *
 * The sites are three of the QA lab's large hosts, which are ours (fixtures/qa-lab/README.md), and
 * three served on loopback. Do not add a site that is not ours. The lab's throttle hosts are left out:
 * they count requests per function instance, so they can let a faster crawl through unthrottled.
 */

/** Enough for a healthy host to reach the fastest pace, and for the run to end in about a minute. */
const PAGES = 60;
/** Fewer on the host that answers after 4 s. */
const LAB: Record<string, number> = {
  large: PAGES,
  'large-slow': PAGES,
  'large-crawl-slow': 8,
};

/**
 * Loopback sites of linked pages, each answering after 50 ms:
 * - `local-fast` always;
 * - `local-503` except its 30th and 31st page requests, answered 503 with Retry-After 3;
 * - `local-throttle` up to 18 requests in each 10 s window, and 429 with Retry-After past it, as the
 *   lab's throttle rule has it, with one count for the whole site.
 */
const LOCAL = ['local-fast', 'local-503', 'local-throttle'] as const;
const WINDOW_MS = 10_000;
const WINDOW_LIMIT = 18;

async function local(
  kind: (typeof LOCAL)[number],
): Promise<{ base: string; close: () => Promise<void> }> {
  let pages = 0;
  let window = 0;
  let inWindow = 0;
  const refuse = (res: http.ServerResponse, status: number, retryAfterS: number) => {
    res.statusCode = status;
    res.setHeader('retry-after', String(retryAfterS));
    res.end();
  };
  const handler: http.RequestListener = (req, res) => {
    const now = Date.now();
    if (Math.floor(now / WINDOW_MS) !== window) {
      window = Math.floor(now / WINDOW_MS);
      inWindow = 0;
    }
    if (kind === 'local-throttle' && ++inWindow > WINDOW_LIMIT)
      return refuse(res, 429, Math.ceil(((window + 1) * WINDOW_MS - now) / 1000));
    if (req.url !== '/' && !req.url?.startsWith('/p/')) {
      res.statusCode = 404;
      res.end();
      return;
    }
    const n = ++pages;
    if (kind === 'local-503' && (n === 30 || n === 31)) return refuse(res, 503, 3);
    const links = Array.from({ length: PAGES }, (_, i) => `<a href="/p/${i}">page ${i}</a>`);
    setTimeout(() => {
      res.setHeader('content-type', 'text/html');
      res.end(`<!doctype html><title>answer ${n}</title><p>page</p>${links.join('')}`);
    }, 50);
  };
  return startServer(handler);
}

async function measure(
  name: string,
  base: string,
  pages: number,
  onLoopback: boolean,
): Promise<string> {
  const sites = new Sites(systemClock, true);
  const starts: number[] = [];
  const statuses = new Map<string, number>();
  const ttfb: number[] = [];
  const real = createFetcher(systemClock, onLoopback ? { bypassSsrf: true } : undefined);
  const fetcher: Fetcher = async (url, identity, limits) => {
    starts.push(performance.now());
    const f = await real(url, identity, limits);
    const status = String(f.status ?? f.error);
    statuses.set(status, (statuses.get(status) ?? 0) + 1);
    if (f.timing.ttfb_ms !== null) ttfb.push(f.timing.ttfb_ms);
    return f;
  };
  const deps = {
    clock: systemClock,
    sites,
    fetcher,
    robotsCache: new RobotsCache(systemClock),
    declarationCache: new DeclarationCache(systemClock),
  };
  const asked = new Set<string>();
  let next = [`${base}/`];
  let served = 0;
  let batch = 0;
  const from = performance.now();
  while (next.length > 0 && asked.size < pages) {
    const urls = next.slice(0, Math.min(MAX_URLS_PER_BATCH, pages - asked.size));
    next = next.slice(urls.length);
    for (const u of urls) asked.add(u);
    const req: BatchRequest = {
      kind: 'crawl',
      check_id: '00000000-0000-4000-8000-0000000000c9',
      site_id: '00000000-0000-4000-8000-0000000000a9',
      batch: ++batch,
      nonce: 'n'.repeat(16),
      jwt: 'x',
      budget: { max_requests: 400, max_bytes: 128 * 1024 * 1024, max_seconds: 240 },
      urls,
    };
    const result = await runBatch(req, deps);
    if (result.kind !== 'crawl') throw new Error('crawl');
    served += result.pages.filter((p) => p.response === 'served').length;
    const queued = new Set(next);
    next.push(...result.discovered_urls.filter((u) => !asked.has(u) && !queued.has(u)));
  }
  const seconds = (performance.now() - from) / 1000;
  const gaps = starts.slice(1).map((t, i) => t - starts[i]!);
  ttfb.sort((a, b) => a - b);
  const cells = [
    name,
    `${served} of ${asked.size}`,
    String(starts.length),
    seconds.toFixed(1),
    (seconds / starts.length).toFixed(2),
    `${Math.min(...gaps).toFixed(0)} / ${Math.max(...gaps).toFixed(0)}`,
    `${ttfb[ttfb.length >> 1] ?? 0} / ${ttfb.at(-1) ?? 0}`,
    [...statuses].map(([s, n]) => `${s}: ${n}`).join(', '),
    String(sites.limiter(sites.keyOf(base)).gapMs()),
  ];
  return `| ${cells.join(' | ')} |`;
}

const only = process.argv.slice(2);
const wanted = (name: string) => only.length === 0 || only.includes(name);
const servers = await Promise.all(LOCAL.map(local));
const rows = await Promise.all([
  ...LOCAL.map((name, i) => ({ name, base: servers[i]!.base }))
    .filter((s) => wanted(s.name))
    .map((s) => measure(s.name, s.base, PAGES, true)),
  ...Object.entries(LAB)
    .filter(([name]) => wanted(name))
    .map(([name, pages]) => measure(name, `https://${name}.lab.crawlmouse.com`, pages, false)),
]);
for (const s of servers) await s.close();
const header = [
  'Site',
  'Pages served',
  'Requests',
  'Seconds',
  's a request',
  'Start gap min / max ms',
  'TTFB p50 / max ms',
  'Answers',
  'Gap at the end ms',
];
process.stdout.write(
  `${[`| ${header.join(' | ')} |`, `|${header.map(() => ' --- |').join('')}`, ...rows].join('\n')}\n`,
);
