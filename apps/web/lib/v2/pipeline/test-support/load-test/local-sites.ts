/**
 * The load test's sites (issue #512): one HTTP server per audit on 127.0.0.1, each answering for a
 * made-up host, `load-{n}.test`. The pipeline plans and records `https://load-{n}.test/...`, so each
 * site has a politeness limiter of its own, and the two fetchers here carry those requests to the
 * site's loopback server. `localUrl` throws for any other host, so a load test asks nothing of a
 * site that is not one of these.
 */
import { safeFetch } from '@crawlmouse/engine/v2/pipeline';
import type { Clock } from '../../../../../../../packages/worker/src/clock';
import {
  createFetcher,
  type Fetcher,
} from '../../../../../../../packages/worker/src/fetch/fetcher';
import {
  startServer,
  type FixtureServer,
} from '../../../../../../../packages/worker/src/test-support/http';

export interface LocalSites {
  hosts: string[];
  /** The loopback address a site's URL is served at; throws for a URL of any other site. */
  localUrl(url: string): string;
  /** `safeFetch` for discovery, to these sites only. */
  fetch: typeof safeFetch;
  /** The worker's own fetcher, to these sites only. */
  fetcher(clock: Clock): Fetcher;
  /** Requests a site has received. */
  requests(host: string): number;
  close(): Promise<void>;
}

const SECTIONS = ['guides', 'products', 'notes'] as const;

/** The site's paths: the home page, then `pages - 1` pages over three sections. */
export const pathsOf = (pages: number): string[] => [
  '/',
  ...Array.from({ length: pages - 1 }, (_, i) => `/${SECTIONS[i % SECTIONS.length]}/page-${i + 1}`),
];

function pageHtml(host: string, paths: readonly string[], at: number): string {
  const path = paths[at]!;
  const link = (i: number) => {
    const to = paths[(i + paths.length) % paths.length]!;
    return `<a href="${to}">Read about ${to === '/' ? 'this site' : to.slice(1).replace('/', ' ')}</a>`;
  };
  const links =
    at === 0 ? paths.map((_, i) => link(i)).slice(1) : [link(0), link(at - 1), link(at + 1)];
  const text = `Page ${at + 1} of ${host} describes one subject in plain words for a reader. `;
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    `<title>Page ${at + 1} of ${host}</title>`,
    `<meta name="description" content="What page ${at + 1} of ${host} covers.">`,
    `<link rel="canonical" href="https://${host}${path}"></head><body><main>`,
    `<h1>Page ${at + 1}</h1><p>${text.repeat(20)}</p>`,
    `<ul>${links.map((l) => `<li>${l}</li>`).join('')}</ul></main></body></html>`,
  ].join('');
}

/** What a site answers for a path. */
export function answerOf(
  host: string,
  paths: readonly string[],
  path: string,
): { status: number; type: string; body: string } {
  if (path === '/robots.txt') {
    const body = `User-agent: *\nAllow: /\nSitemap: https://${host}/sitemap.xml\n`;
    return { status: 200, type: 'text/plain', body };
  }
  if (path === '/sitemap.xml') {
    const urls = paths.map((p) => `<url><loc>https://${host}${p}</loc></url>`).join('');
    return {
      status: 200,
      type: 'application/xml',
      body: `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`,
    };
  }
  const at = paths.indexOf(path);
  if (at < 0) return { status: 404, type: 'text/plain', body: 'Not found' };
  return { status: 200, type: 'text/html; charset=utf-8', body: pageHtml(host, paths, at) };
}

export async function startLocalSites(
  count: number,
  opts: { pages: number; latencyMs: number },
): Promise<LocalSites> {
  const paths = pathsOf(opts.pages);
  const servers = new Map<string, FixtureServer>();
  for (let n = 1; n <= count; n++) {
    const host = `load-${n}.test`;
    servers.set(
      host,
      await startServer((req, res) => {
        const { status, type, body } = answerOf(host, paths, (req.url ?? '/').split('?')[0]!);
        setTimeout(() => {
          res.statusCode = status;
          res.setHeader('content-type', type);
          res.end(body);
        }, opts.latencyMs);
      }),
    );
  }

  const localUrl = (url: string): string => {
    const u = new URL(url);
    // `host` keeps a port that is not the scheme's default, and no test site has one.
    const server = servers.get(u.host);
    if (!server) throw new Error(`load test: ${u.host} is not one of its local test sites`);
    return `${server.base}${u.pathname}${u.search}`;
  };

  return {
    hosts: [...servers.keys()],
    localUrl,
    fetch: async (url, options) => {
      const got = await safeFetch(localUrl(url), {
        ...options,
        // The sites send no redirect; following none keeps every request on `localUrl`.
        followRedirects: false,
        bypassSsrf: true,
      });
      return { ...got, finalUrl: url };
    },
    fetcher: (clock) => {
      const inner = createFetcher(clock, { bypassSsrf: true });
      return async (url, identity, limits) => {
        const got = await inner(localUrl(url), identity, limits);
        return { ...got, url, finalUrl: got.finalUrl === null ? null : url };
      };
    },
    requests: (host) => servers.get(host)?.requests.length ?? 0,
    close: async () => {
      await Promise.all([...servers.values()].map((s) => s.close()));
    },
  };
}
