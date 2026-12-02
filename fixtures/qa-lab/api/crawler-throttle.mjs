/**
 * crawler-throttle.lab.crawlmouse.com: the slow site's pages, answered at once to Crawlmouse's own crawler
 * and with 429 to every other user agent, so a check's crawl finishes and its crawler tests do not
 * (owner rule R3: the crawl's rows compare, the crawler rows say "not compared"). The crawler tests send
 * the AI crawlers' and a browser's user agents; six 429s in a row stop the site for them
 * (`packages/worker/src/politeness/sites.ts` STOP_AFTER_429S), which leaves the access batch partial.
 * robots.txt, the sitemap and the stylesheet answer everyone at once. `vercel.json` rewrites the host here.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileFor } from './slow.mjs';

/** The host this function serves (generate.mjs routes it here; scripts/qa/accounts.ts names it). */
export const HOSTS = { crawlerThrottle: 'crawler-throttle.lab.crawlmouse.com' };

/** Seconds a refused agent is told to wait: short, so the stop comes quickly. */
export const RETRY_AFTER_S = 1;

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'sites', 'slow');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

/** Our crawler names itself in its user agent (Crawlmouse/2.0); nothing else does. */
export const isOurCrawler = (ua) => typeof ua === 'string' && /crawlmouse/i.test(ua);

/** What the site answers for a path and a user agent. `read` is a parameter so the rule can be tested. */
export function answer(path, ua, { files, read }) {
  const file = fileFor(path, files);
  if (file === null) return { status: 404, type: TYPES['.txt'], body: 'Not found\n', headers: {} };
  const ext = extname(file);
  if (ext === '.html' && !isOurCrawler(ua)) {
    return {
      status: 429,
      type: TYPES['.txt'],
      body: 'Too many requests\n',
      headers: { 'retry-after': String(RETRY_AFTER_S) },
    };
  }
  return {
    status: 200,
    type: TYPES[ext] ?? 'application/octet-stream',
    body: read(file),
    headers: {},
  };
}

let files;
const listed = (dir = ROOT) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listed(join(dir, e.name)) : [relative(ROOT, join(dir, e.name))],
  );

export default function handler(req, res) {
  files ??= listed();
  const raw = new URL(req.url, 'https://crawler-throttle.lab.crawlmouse.com').searchParams.get(
    'path',
  );
  const out = answer(raw, req.headers['user-agent'], {
    files,
    read: (f) => readFileSync(join(ROOT, f), 'utf8'),
  });
  res.statusCode = out.status;
  res.setHeader('content-type', out.type);
  for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
  res.end(out.body);
}
