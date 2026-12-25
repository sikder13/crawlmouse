/**
 * Test support, never imported by app code: a small site served over HTTP on this machine, and the
 * check pipeline that monitors it. The site's owner can remove one link (`unlink`), which leaves a page
 * its sitemap still lists with no link to it.
 *
 * A check runs production's steps (`runCheck` over `checkSteps`) with the crawl worker's own service
 * started in this process: the worker requests each page of the site over HTTP, and the rows are
 * written to the PGlite database given. What differs from production:
 *
 * - `https://<SITE_HOST>` is requested at the local server's address, past the SSRF guard, which
 *   refuses a loopback address; a request to any other host throws;
 * - the pipeline store is `sqlPipelineStore`, and evidence is kept in memory;
 * - time is the worker's virtual clock, so pacing and polling take no real time;
 * - no page is rendered in a browser (there is no daily budget), as in steps/pipeline.test.ts.
 */
import type { PGlite } from '@electric-sql/pglite';
import { safeFetch } from '@crawlmouse/engine/v2/pipeline';
import type { Check } from '@crawlmouse/types/v2';
import { runCheck, type CheckStepTools } from '../../../../../../inngest/check';
import type { CheckFinished, CheckRequested } from '../../../../../../inngest/check-events';
import { createFetcher } from '../../../../../../packages/worker/src/fetch/fetcher';
import { startServer } from '../../../../../../packages/worker/src/test-support/http';
import { startWorker } from '../../../worker-client/__tests__/in-process-worker';
import { createWorkerClient } from '../../../worker-client/client';
import { CRAWL_USER_AGENT } from '../../pipeline/discover';
import { requestCheck } from '../../pipeline/request';
import { checkSteps, NO_DAILY_BUDGET, type StepDeps } from '../../pipeline/steps';
import { memoryEvidenceStore } from '../../pipeline/test-support/memory-evidence';
import { pglitePersistDb } from '../../pipeline/test-support/pglite';
import { sqlPipelineStore } from '../../pipeline/test-support/sql-store';

/** A reserved name (RFC 6761), so it is nobody's site. */
export const SITE_HOST = 'alert-proof.test';
const ORIGIN = `https://${SITE_HOST}`;
/** The page whose one link the site's owner removes. */
export const UNLINKED = '/guides/winter-storage';

const GUIDES = [
  '/guides/choosing-a-tent',
  '/guides/cleaning-a-stove',
  '/guides/folding-a-map',
  '/guides/packing-a-rucksack',
  UNLINKED,
];
const NOTES = [
  '/notes/autumn-opening-hours',
  '/notes/new-river-path',
  '/notes/spring-repair-day',
  '/notes/volunteer-evening',
];
const PATHS = ['/', ...GUIDES, ...NOTES];

const titleOf = (path: string) =>
  path === '/' ? 'Camping advice' : path.replace(/^\/[a-z]+\//, '').replace(/-/g, ' ');

/** Words no other page uses, so no page reads as a near-duplicate of another. */
const words = (n: number, path: string) =>
  Array.from({ length: n }, (_, i) => `${titleOf(path).replace(/ /g, '')}${i}`).join(' ');

function pageHtml(path: string, linked: boolean): string {
  const to = path === '/' ? PATHS.filter((p) => p !== '/' && (linked || p !== UNLINKED)) : ['/'];
  const links = to.map((p) => `<p><a href="${p}">${titleOf(p)}</a></p>`).join('');
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${titleOf(path)}</title>` +
    `<meta name="description" content="About ${titleOf(path)}."></head>` +
    `<body><main><h1>${titleOf(path)}</h1><p>${words(160, path)}</p>${links}</main></body></html>`
  );
}

export interface MonitoredSite {
  /** Removes the home page's link to UNLINKED; the page and its sitemap entry stay. */
  unlink(): void;
  /** The paths the worker and discovery requested from the local server, in order. */
  requested(): string[];
  /** Runs one check to its end and answers the `check.finished` event it sent. */
  check(trigger: Check['trigger']): Promise<CheckFinished>;
  stop(): Promise<void>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export async function startMonitoredSite(db: PGlite, siteId: string): Promise<MonitoredSite> {
  let linked = true;
  const server = await startServer((req, res) => {
    const path = req.url ?? '/';
    if (path === '/robots.txt') {
      res.setHeader('content-type', 'text/plain');
      return void res.end(`User-agent: *\nAllow: /\n\nSitemap: ${ORIGIN}/sitemap.xml\n`);
    }
    if (path === '/sitemap.xml') {
      res.setHeader('content-type', 'application/xml');
      const urls = PATHS.map((p) => `<url><loc>${ORIGIN}${p}</loc></url>`).join('');
      return void res.end(`<?xml version="1.0"?><urlset>${urls}</urlset>`);
    }
    if (!PATHS.includes(path)) {
      res.statusCode = 404;
      return void res.end('not found');
    }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(pageHtml(path, linked));
  });
  const atServer = (url: string): string => {
    const u = new URL(url);
    if (u.origin !== ORIGIN) throw new Error(`monitored-site: a request to ${u.origin}`);
    return `${server.base}${u.pathname}${u.search}`;
  };
  const named = (url: string) => url.replace(server.base, ORIGIN);

  const worker = await startWorker({}, (clock) => {
    const fetcher = createFetcher(clock, { bypassSsrf: true });
    return async (url, identity, limits) => {
      const out = await fetcher(atServer(url), identity, limits);
      return { ...out, url, finalUrl: out.finalUrl === null ? null : named(out.finalUrl) };
    };
  });
  const { clock } = worker;
  // Checks happen from now on, so their times are later than what the database stamps itself.
  clock.advance(Date.now() - clock.now());

  const store = sqlPipelineStore(db);
  const client = createWorkerClient({
    url: worker.base,
    signingSecret: worker.signingSecret,
    privateKey: worker.privateKey,
    now: () => clock.now(),
  });
  let ids = 0;
  const deps: StepDeps = {
    store,
    evidence: memoryEvidenceStore(),
    persistDb: pglitePersistDb(db),
    worker: () => client,
    now: () => clock.now(),
    nonce: () => `monitored-site-nonce-${String(++ids).padStart(8, '0')}`,
    env: { VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40) },
    render: {
      client: { content: async () => ({ ok: false }) } as never,
      caps: { perCheckMs: 3_600_000, perDayMs: 36_000_000 },
      daily: NO_DAILY_BUDGET,
      inFlight: 2,
    },
    discover: {
      fetch: async (url, opts) => {
        const res = await safeFetch(atServer(url), { ...opts, bypassSsrf: true });
        return { ...res, finalUrl: named(res.finalUrl) };
      },
      userAgent: CRAWL_USER_AGENT,
      now: () => clock.now(),
    },
  };

  return {
    unlink: () => void (linked = false),
    requested: () => server.requests.map((r) => r.url),
    async check(trigger) {
      clock.advance(DAY_MS);
      // The site is due now, as the scheduler tick finds it; a scheduled check's id is keyed on this.
      await db.query(`update public.sites set next_check_at = $2 where id = $1`, [
        siteId,
        new Date(clock.now()).toISOString(),
      ]);
      const asked: CheckRequested[] = [];
      const { checkId } = await requestCheck(
        {
          store,
          send: async (e) => void asked.push(e.data),
          now: () => clock.now(),
          newId: () => crypto.randomUUID(),
          env: {},
        },
        { siteId, trigger },
      );
      const finished: CheckFinished[] = [];
      const step: CheckStepTools = {
        run: async (_id, fn) => JSON.parse(JSON.stringify(await fn())),
        // The worker's batch does real HTTP: it ends before virtual time moves on.
        sleep: async (_id, ms) => {
          await worker.worker.idle();
          clock.advance(ms);
        },
        sendEvent: async (_id, e) => {
          if (e.name === 'check.finished') finished.push(e.data);
        },
      };
      const result = await runCheck(
        { event: { data: asked[0]! }, step, runId: `run-${checkId}` },
        checkSteps(deps),
      );
      if (finished.length !== 1)
        throw new Error(`monitored-site: the check ended ${JSON.stringify(result)}`);
      return finished[0]!;
    },
    async stop() {
      await worker.stop();
      await server.close();
    },
  };
}
