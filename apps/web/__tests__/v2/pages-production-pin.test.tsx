/**
 * §13 for /help and its articles, /developers, /agencies and /status, pinned to production: every
 * one of them that production's sitemap lists keeps, on this branch, production's words, title,
 * meta description, robots, canonical, h1, JSON-LD and sitemap entry. The restyle is design only.
 *
 * The fixture is production read signed out (`scripts/pages-production-capture.mjs`; its header
 * says what each field is). It records the commit production reported and the time, so a failure
 * after production changes reads as "re-capture", not as a regression here. One value was edited by
 * hand since: issue #613 took " in seconds" out of the default description, which /status inherits.
 *
 * This branch's side: the route module's metadata with the root layout's filling what the page
 * leaves unset (`headFromMetadata`, as the SEO page tests read it), the page rendered to static
 * HTML (`loadPage` with the v2 rewrites on, under `productionSwitches` below: the page production
 * serves, which the test asserts by `SERVED_BY`), and `app/sitemap.ts`. A static render of the
 * page does not include the root layout's Organization block, so the test adds it, as Next does on
 * every page. JSON-LD blocks are compared as a set (each block equal, none missing or extra),
 * because their order in the served page follows streaming, not the page.
 *
 * The words are the text of <main>: scripts and comments removed, each tag a space, entities
 * decoded, whitespace collapsed; the capture script reads production the same way.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/fonts', () => ({
  fraunces: { variable: '' },
  geist: { variable: '' },
  geistMono: { variable: '' },
  plexDisplay: { variable: '' },
  plexText: { variable: '' },
  plexNum: { variable: '' },
}));
vi.mock('@/lib/marketing-fonts', () => ({ MARKETING_FONT_VARIABLES: '' }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({}) }));
vi.mock('@/lib/sitemap-reports', () => ({ fetchIndexableReportSlugs: async () => [] }));
vi.mock('next/navigation', async (actual) => ({
  ...(await actual<typeof import('next/navigation')>()),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/lib/analytics-server', () => ({ captureServerEvent: async () => {} }));

import { metadata as rootMetadata } from '../../app/layout';
import sitemap from '../../app/sitemap';
import { organizationLd } from '../../lib/seo/jsonld';
import { headFromMetadata } from '../../lib/seo/page-rules';
import { loadPage, ORIGIN } from '../helpers/public-pages';

interface ProdPage {
  status: number;
  title: string | null;
  description: string | null;
  robots: string | null;
  canonicalPath: string | null;
  h1: string[];
  jsonLd: unknown[];
  mainWords: string | null;
}
interface SitemapEntry {
  path: string;
  lastmod: string | null;
  changefreq: string | null;
  priority: string | null;
}
const fixture = JSON.parse(
  readFileSync(resolve(__dirname, '../__fixtures__/pages-production.json'), 'utf8'),
) as {
  commit: string;
  capturedAt: string;
  sitemap: SitemapEntry[];
  pages: Record<string, ProdPage>;
};

const IN_SET = /^\/(?:help(?:\/|$)|developers$|agencies$|status$)/;

function words(html: string): string {
  // Parsed, not pattern-matched: scripts dropped, comments dropped, each tag a space.
  const doc = new JSDOM(`<!doctype html><body>${html}`).window.document;
  const parts: string[] = [];
  const walk = (node: Node): void => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) parts.push((n as Text).data);
      else if (n.nodeType === 1) {
        parts.push(' ');
        if (n.nodeName !== 'SCRIPT')
          walk(n.nodeName === 'TEMPLATE' ? (n as HTMLTemplateElement).content : n);
        parts.push(' ');
      }
    }
  };
  walk(doc.body);
  return parts.join('').replace(/\s+/g, ' ').trim();
}

/** A JSON value with its object keys sorted, as one string: equal blocks give equal strings. */
const canon = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x as object).sort(([a], [b]) => a.localeCompare(b)))
      : x,
  );

/**
 * The switches production runs with, as its pages show them. Its Organization block is the one
 * `organizationLd()` draws with V2_CHECKS_PUBLIC on; /pricing sells through V2_BILLING; the grades
 * article reads "three parts" (V2_AI_LETTER_THREE_PARTS); /agencies marks the white-label and
 * domain rows "Coming soon" (V2_HIDE_FEATURES); /status prints the deployed commit, which is the one
 * the fixture recorded. The account door and the pipeline are off there. Each of these is checked
 * by a comparison below: a wrong switch changes a JSON-LD block or a page's words.
 */
function productionSwitches(): void {
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('V2_BILLING', '1');
  vi.stubEnv('V2_AI_LETTER_THREE_PARTS', '1');
  vi.stubEnv('V2_HIDE_FEATURES', 'agency_white_label:coming,agency_domain:coming');
  vi.stubEnv('VERCEL_GIT_COMMIT_SHA', fixture.commit);
  vi.stubEnv('V2_ACCOUNT_DOOR', '');
  vi.stubEnv('V2_PIPELINE', '');
}

/** The route production serves each path from, with the v2 rewrites on (`lib/v2/rewrites.ts`). */
const SERVED_BY: Record<string, string> = {
  '/developers': '/v2-developers',
  '/status': '/v2-kept/status',
};

afterEach(() => vi.unstubAllEnvs());

describe('the words of a page', () => {
  it('drops scripts and comments, and reads each tag as a space', () => {
    expect(
      words('<p>Fix&nbsp;it</p><script>var a = "<b>x</b>";</script><!-- note --><b>one</b>two'),
    ).toBe('Fix\u00a0it one two'.replace(/\s+/g, ' '));
  });
});

describe('the fixture: production, read signed out', () => {
  it('holds the whole set, each page served and read', () => {
    // A capture that read nothing would make every comparison below pass on empty values.
    const paths = Object.keys(fixture.pages);
    expect(paths.length).toBeGreaterThanOrEqual(15);
    expect(paths).toEqual(expect.arrayContaining(['/help', '/developers', '/agencies', '/status']));
    for (const [path, page] of Object.entries(fixture.pages)) {
      expect(page.status, path).toBe(200);
      expect(page.title, path).toBeTruthy();
      expect(page.h1.length, path).toBe(1);
      expect((page.mainWords ?? '').split(' ').length, path).toBeGreaterThan(40);
    }
    expect(fixture.commit).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe('each page keeps what production serves', () => {
  for (const [path, prod] of Object.entries(fixture.pages)) {
    it(path, async () => {
      productionSwitches();
      const page = await loadPage(path, 'on');
      // The restyled page, not v1's: /developers and /status are rewritten to their v2 pages, and
      // /help and /agencies are v2 routes of their own. A walk that mapped /developers or /status to
      // v1 would compare v1 with production.
      expect(page.servedBy, `${path} is served by its v2 page`).toBe(SERVED_BY[path] ?? path);
      const head = headFromMetadata(page.meta, rootMetadata, ORIGIN);
      const doc = new JSDOM(page.html).window.document;
      const main = doc.querySelector('main');
      expect(main, `${path} renders a <main>`).not.toBeNull();

      expect(head.title, `${path} title`).toBe(prod.title);
      expect(head.descriptions, `${path} description`).toEqual(
        prod.description === null ? [] : [prod.description],
      );
      expect(head.robots, `${path} robots`).toEqual(prod.robots === null ? [] : [prod.robots]);
      expect(
        head.canonicals.map((c) => new URL(c).pathname),
        `${path} canonical`,
      ).toEqual(prod.canonicalPath === null ? [] : [prod.canonicalPath]);
      expect(
        [...doc.querySelectorAll('h1')].map((h) =>
          (h.textContent ?? '').replace(/\s+/g, ' ').trim(),
        ),
        `${path} h1`,
      ).toEqual(prod.h1);

      const built = [
        organizationLd(),
        ...[...doc.querySelectorAll('script[type="application/ld+json"]')].map(
          (s) => JSON.parse(s.textContent ?? 'null') as unknown,
        ),
      ];
      expect(built.map(canon).sort(), `${path} JSON-LD`).toEqual(prod.jsonLd.map(canon).sort());

      expect(words(main!.innerHTML), `${path} words`).toBe(prod.mainWords);
    });
  }
});

describe('the sitemap', () => {
  it('lists the set with production’s entries', async () => {
    productionSwitches();
    const built = (await sitemap())
      .map((e) => ({
        path: new URL(e.url).pathname,
        lastmod: e.lastModified === undefined ? null : new Date(e.lastModified).toISOString(),
        changefreq: e.changeFrequency ?? null,
        priority: e.priority === undefined ? null : String(e.priority),
      }))
      .filter((e) => IN_SET.test(e.path));
    const prod = fixture.sitemap.map((e) => ({
      ...e,
      lastmod: e.lastmod === null ? null : new Date(e.lastmod).toISOString(),
    }));
    expect(built).toEqual(prod);
  });
});
