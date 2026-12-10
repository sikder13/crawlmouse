#!/usr/bin/env node
/**
 * What production serves for /help (and its articles), /developers, /agencies and /status, read
 * signed out, as the fixture the §13 pin compares the restyled pages against
 * (`__tests__/v2/pages-production-pin.test.tsx`).
 *
 *   node scripts/pages-production-capture.mjs [origin] [name]
 *
 * The file is written to `__tests__/__fixtures__/<name>.json` beside this script's package, and
 * nowhere else: `name` (default `pages-production`) keeps only lower-case letters, digits and
 * hyphens, so no argument or fetched text can choose a directory.
 *
 * It reads `<origin>/sitemap.xml`, keeps the entries for /help and its articles, /developers, /agencies and /status, and records
 * each entry (loc path, lastmod, changefreq, priority). For each of those pages it records the
 * <title>, the meta description, the robots meta, the canonical's path, the h1 texts, the JSON-LD
 * blocks parsed, and the words of <main>: scripts and comments removed, each tag a space, entities
 * decoded, whitespace collapsed. It sends no cookie and follows no redirect (a redirect is recorded
 * as its status, and the pin then fails on it). The commit production reports at /api/health is
 * recorded with the time, so a reader knows which deployment the fixture describes.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const origin = process.argv[2] ?? 'https://crawlmouse.com';
const OUT_DIR = fileURLToPath(new URL('../__tests__/__fixtures__/', import.meta.url));
const slug = (process.argv[3] ?? 'pages-production').toLowerCase().replace(/[^a-z0-9-]/g, '');
if (slug === '') throw new Error('the fixture name keeps no letter, digit or hyphen');
const out = join(OUT_DIR, `${slug}.json`);
const IN_SET = /^\/(?:help(?:\/|$)|developers$|agencies$|status$)/;

/** The words of an HTML fragment, as the pin reads them. Shared shape with the test's own copy. */
export function words(html) {
  // Parsed, not pattern-matched: scripts dropped, comments dropped, each tag a space.
  const doc = new JSDOM(`<!doctype html><body>${html}`).window.document;
  const parts = [];
  const walk = (node) => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) parts.push(n.data);
      else if (n.nodeType === 1) {
        parts.push(' ');
        if (n.nodeName !== 'SCRIPT') walk(n.nodeName === 'TEMPLATE' ? n.content : n);
        parts.push(' ');
      }
    }
  };
  walk(doc.body);
  return parts.join('').replace(/\s+/g, ' ').trim();
}

async function get(path) {
  const res = await fetch(origin + path, { redirect: 'manual', headers: { accept: 'text/html' } });
  return { status: res.status, body: res.status === 200 ? await res.text() : '' };
}

const xml = (await get('/sitemap.xml')).body;
const sitemap = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)]
  .map(([, u]) => {
    const tag = (t) => u.match(new RegExp(`<${t}>([^<]*)</${t}>`))?.[1] ?? null;
    return {
      path: new URL(tag('loc')).pathname,
      lastmod: tag('lastmod'),
      changefreq: tag('changefreq'),
      priority: tag('priority'),
    };
  })
  .filter((e) => IN_SET.test(e.path));
if (sitemap.length === 0)
  throw new Error('no /help, /developers, /agencies or /status entry in the sitemap');

const pages = {};
for (const { path } of sitemap) {
  const { status, body } = await get(path);
  if (status !== 200) {
    pages[path] = { status };
    continue;
  }
  const doc = new JSDOM(body).window.document;
  const meta = (name) => doc.querySelector(`meta[name="${name}"]`)?.getAttribute('content') ?? null;
  const canonical = doc.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? null;
  const main = doc.querySelector('main');
  pages[path] = {
    status,
    title: doc.querySelector('title')?.textContent ?? null,
    description: meta('description'),
    robots: meta('robots'),
    canonicalPath: canonical === null ? null : new URL(canonical, origin).pathname,
    h1: [...doc.querySelectorAll('h1')].map((h) => h.textContent.replace(/\s+/g, ' ').trim()),
    jsonLd: [...doc.querySelectorAll('script[type="application/ld+json"]')].map((s) =>
      JSON.parse(s.textContent),
    ),
    mainWords: main ? words(main.innerHTML) : null,
  };
}

const health = await (await fetch(`${origin}/api/health`)).json();
writeFileSync(
  out,
  `${JSON.stringify({ origin, commit: health.commit, capturedAt: new Date().toISOString(), sitemap, pages }, null, 2)}\n`,
);
console.log(`${Object.keys(pages).length} pages, ${sitemap.length} sitemap entries -> ${out}`);
