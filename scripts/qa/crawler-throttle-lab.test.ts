/**
 * crawler-throttle.lab.crawlmouse.com (fixtures/qa-lab/api/crawler-throttle.mjs): a check's crawl finishes
 * and its crawler tests do not (owner rule R3), because HTML pages answer Crawlmouse at once and every other
 * user agent with 429.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  answer,
  isOurCrawler,
  RETRY_AFTER_S,
  // @ts-expect-error a plain .mjs served by Vercel as it is, with no declaration file
} from '../../fixtures/qa-lab/api/crawler-throttle.mjs';

const ROOT = join(__dirname, '..', '..', 'fixtures', 'qa-lab', 'sites', 'slow');
const listed = (dir = ROOT): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listed(join(dir, e.name)) : [relative(ROOT, join(dir, e.name))],
  );
const files = listed();
const read = (f: string) => readFileSync(join(ROOT, f), 'utf8');
const get = (path: string, ua: string | undefined) => answer(path, ua, { files, read });

// The worker's real strings are tried in packages/worker/src/batch/crawler-throttle-lab.test.ts; these
// vary what the matcher reads: the tag alone, and AI crawlers carrying it, must not pass for our crawl.
const OURS = ['Mozilla/5.0 (compatible; Crawlmouse/2.0; +https://crawlmouse.com/bot)'];
const TAG = 'Crawlmouse/2.0 (+https://crawlmouse.com/bot)';
const OTHERS = [
  TAG,
  `Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot) ${TAG}`,
  `Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com) ${TAG}`,
  'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'mozilla/5.0 (compatible; crawlmouse/2.0; +https://crawlmouse.com/bot)',
  'Mozilla/5.0 (compatible; Crawlmouse/2.0; +https://crawlmouse.com/bot) extra',
  'crawlmouse-test',
  '',
  undefined,
];
const pages = files
  .filter((f) => f.endsWith('.html'))
  .map((f) => `/${f.replace(/index\.html$/, '')}`);

describe('the crawler-throttle lab', () => {
  it('answers every HTML page at once, with its page, to our crawl’s own user agent', () => {
    expect(pages.length).toBeGreaterThan(3);
    for (const ua of OURS) {
      expect(isOurCrawler(ua), ua).toBe(true);
      for (const p of pages) expect(get(p, ua).status, `${ua} ${p}`).toBe(200);
    }
    expect(get('/', OURS[0]).body).toBe(read('index.html'));
  });

  it('answers every HTML page with 429 and a short Retry-After to any other agent', () => {
    for (const ua of OTHERS) {
      expect(isOurCrawler(ua), String(ua)).toBe(false);
      for (const p of pages) {
        const out = get(p, ua);
        expect([p, out.status, out.headers['retry-after']]).toEqual([
          p,
          429,
          String(RETRY_AFTER_S),
        ]);
      }
    }
  });

  it('answers robots.txt, the sitemap and the stylesheet to everyone, and 404 for a path it does not list', () => {
    for (const ua of [...OURS, ...OTHERS]) {
      for (const p of ['/robots.txt', '/sitemap.xml', '/style.css'])
        expect(get(p, ua).status).toBe(200);
      expect(get('/no-such-page/', ua).status).toBe(404);
      expect(get('/../../vercel.json', ua).status).toBe(404);
    }
  });

  it('is routed by its host, and its function ships the slow site’s files', () => {
    const config = JSON.parse(
      readFileSync(join(__dirname, '..', '..', 'fixtures', 'qa-lab', 'vercel.json'), 'utf8'),
    );
    expect(config.functions['api/crawler-throttle.mjs']).toEqual({
      includeFiles: 'sites/slow/**',
      maxDuration: 10,
    });
    expect(config.routes).toContainEqual({
      src: '/(.*)',
      has: [{ type: 'host', value: 'crawler-throttle.lab.crawlmouse.com' }],
      dest: '/api/crawler-throttle?path=/$1',
    });
  });
});
