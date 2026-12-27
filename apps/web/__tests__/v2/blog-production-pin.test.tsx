/**
 * §13 for the blog set, pinned to production: every page under /blog, /guides and /authors that
 * production's sitemap lists keeps, on this branch, production's words, title, meta description,
 * robots, canonical, h1, JSON-LD and sitemap entry. The restyle is design only, but for the one
 * change issue #424 makes to the words: the decorative arrow after "Read more" is dropped.
 *
 * The fixture is production read signed out on 2026-12-09 at 05:12 UTC, at production commit 125e2fe92
 * (its `capturedAt` and `commit`), so a failure after production changes reads as "re-capture".
 *
 * This branch's side: the route module's metadata with the root layout's filling what the page
 * leaves unset (`headFromMetadata`, as the SEO page tests read it), the page rendered to static
 * HTML (`loadPage` with the v2 rewrites on, under `productionSwitches` below: the `/v2-kept/` page
 * production serves, which the test asserts), and `app/sitemap.ts`. A static render of the
 * page does not include the root layout's Organization block, so the test adds it, as Next does on
 * every page. JSON-LD blocks are compared as a set (each block equal, none missing or extra),
 * because their order in the served page follows streaming, not the page.
 *
 * The words are the text of <main>: scripts and comments removed, each tag a space, entities
 * decoded, whitespace collapsed; the fixture holds production's read the same way.
 *
 * The share tags (every `og:`, `twitter:`, `article:`, `profile:` and `book:` meta, in order) were
 * read later, signed out, on 2026-12-09 at 09:28 UTC at production commit 8fb8efe9d
 * (`socialCapturedAt`, `socialCommit`): those `<meta property|name content>` tags of the served
 * <head>, entities decoded. This
 * branch's are built by Next's own code (`next/dist/lib/metadata`): the page's `openGraph` and
 * `twitter` replace the root layout's whole, as Next merges them; the root's `opengraph-image.tsx`
 * is the layout's image; `resolveOpenGraph`, `resolveTwitter` and Next's twitter fill from openGraph
 * resolve them; `OpenGraphMetadata` and `TwitterMetadata` render them. ONE PART IS NOT COMPARED BYTE
 * FOR BYTE: the query Next adds to a file image's URL, a content hash of the file made at build
 * (production serves `/opengraph-image?e3658e0e44112359`; Next's `interpolateName` over the source
 * here gives `6204389804abf8fd`, so the build hashes something other than the bare source). For a
 * file image the test requires the same path and a 16-hex query, and nothing more.
 *
 * Edited by hand since the capture: issue #613 took " in seconds" out of the default description, so
 * the share tags that inherit it hold the new wording.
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

import type { Metadata } from 'next';
import { renderToStaticMarkup } from 'react-dom/server';
import { OpenGraphMetadata, TwitterMetadata } from 'next/dist/lib/metadata/generate/opengraph';
import {
  resolveOpenGraph,
  resolveTwitter,
} from 'next/dist/lib/metadata/resolvers/resolve-opengraph';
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
  /** Every og:, twitter:, article:, profile: and book: meta of the served head, in order. */
  social: [string, string][];
}
interface SitemapEntry {
  path: string;
  lastmod: string | null;
  changefreq: string | null;
  priority: string | null;
}
const fixture = JSON.parse(
  readFileSync(resolve(__dirname, '../__fixtures__/blog-production.json'), 'utf8'),
) as {
  commit: string;
  capturedAt: string;
  socialCommit: string;
  socialCapturedAt: string;
  sitemap: SitemapEntry[];
  pages: Record<string, ProdPage>;
};

const IN_SET = /^\/(?:blog|guides|authors)(?:\/|$)/;

function words(html: string): string {
  const stripped = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]+>/g, ' ');
  const text = new JSDOM(`<!doctype html><body>${stripped}`).window.document.body.textContent ?? '';
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * The one change to production's words this branch makes (issue #424, item 4): the decorative arrow
 * after "Read more" in a post row on /blog, /blog/research and an author page is dropped. Applied
 * to production's side, so this branch's words must match it exactly.
 */
const withoutReadMoreArrow = (text: string | null) =>
  text === null ? null : text.replace(/Read more →/g, 'Read more');

/** A JSON value with its object keys sorted, as one string: equal blocks give equal strings. */
const canon = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x as object).sort(([a], [b]) => a.localeCompare(b)))
      : x,
  );

/**
 * The switches production runs with, as its pages show them: its Organization block is the one
 * `organizationLd()` draws with V2_CHECKS_PUBLIC on, and /pricing sells through V2_BILLING. The
 * account door and the pipeline are off there. The JSON-LD comparison below fails if this is wrong,
 * because the layout's Organization block is part of every page's set.
 */
function productionSwitches(): void {
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('V2_BILLING', '1');
  vi.stubEnv('V2_ACCOUNT_DOOR', '');
  vi.stubEnv('V2_PIPELINE', '');
}

afterEach(() => vi.unstubAllEnvs());

describe('the fixture: production, read signed out', () => {
  it('holds the whole blog set, each page served and read', () => {
    // A capture that read nothing would make every comparison below pass on empty values.
    const paths = Object.keys(fixture.pages);
    expect(paths.length).toBeGreaterThanOrEqual(20);
    expect(paths).toEqual(expect.arrayContaining(['/blog', '/guides', '/blog/orphan-pages']));
    for (const [path, page] of Object.entries(fixture.pages)) {
      expect(page.status, path).toBe(200);
      expect(page.title, path).toBeTruthy();
      expect(page.h1.length, path).toBe(1);
      expect((page.mainWords ?? '').split(' ').length, path).toBeGreaterThan(50);
    }
    expect(fixture.commit).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe('each page keeps what production serves', () => {
  for (const [path, prod] of Object.entries(fixture.pages)) {
    it(path, async () => {
      productionSwitches();
      const page = await loadPage(path, 'on');
      // The restyled page, not v1's: with V2_CHECKS_PUBLIC on, production serves the blog set
      // through the v2-kept rewrite. A walk that mapped to v1 would compare v1 with production.
      expect(page.servedBy, `${path} is served by the v2 page`).toMatch(/^\/v2-kept\//);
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

      expect(words(main!.innerHTML), `${path} words`).toBe(withoutReadMoreArrow(prod.mainWords));
    });
  }
});

/** A file image's URL as Next serves it: its path and a 16-hex build hash, the hash replaced. */
const FILE_IMAGE = /^(https:\/\/[^/]+\/(?:[^?]+\/)?opengraph-image)\?[0-9a-f]{16}$/;
const BUILD_HASH = '?<build hash>';
/** A stand-in hash for the file image this side builds, masked like production's. */
const ANY_HASH = '?0000000000000000';
const maskFileImage = (tags: [string, string][]): [string, string][] =>
  tags.map(([k, v]) => [k, v.replace(FILE_IMAGE, `$1${BUILD_HASH}`)]);

/**
 * The share tags Next renders for a page with metadata `page` under the root layout, by Next's own
 * resolvers and components. The root's file image goes where Next puts it: on the layout's
 * openGraph, which a page's own openGraph replaces whole.
 */
async function socialTags(
  page: Metadata,
  path: string,
  title: string | null,
  description: string | null,
) {
  const metadataBase = rootMetadata.metadataBase as URL;
  const context = { trailingSlash: false, isStaticMetadataRouteFile: false };
  // Read after the switches are set: the image's alt follows V2_CHECKS_PUBLIC, read at import.
  vi.resetModules();
  const rootImage = await import('../../app/opengraph-image');
  // In the order of Next's image loader (next-metadata-image-loader.js), which the tags follow.
  const fileImage = {
    alt: rootImage.alt,
    type: rootImage.contentType,
    url: `/opengraph-image${ANY_HASH}`,
    width: rootImage.size.width,
    height: rootImage.size.height,
  };
  const layoutOg = {
    ...rootMetadata.openGraph,
    images: rootMetadata.openGraph?.images ?? [fileImage],
  };
  const og = page.openGraph !== undefined ? page.openGraph : layoutOg;
  const tw = page.twitter !== undefined ? page.twitter : rootMetadata.twitter;
  const openGraph = await resolveOpenGraph(og, metadataBase, Promise.resolve(path), context, null);
  let twitter = resolveTwitter(tw, metadataBase, context, null);
  // Next's twitter fill (resolve-metadata.js, postProcessMetadata): what twitter leaves unset it
  // takes from openGraph, then the page.
  if (openGraph) {
    const hasTitle = (t: { title?: unknown } | null | undefined) =>
      !!t && !!(t.title as { absolute?: string } | null)?.absolute;
    const fill: Record<string, unknown> = {};
    if (!hasTitle(twitter)) fill.title = hasTitle(openGraph) ? openGraph.title : title;
    if (!twitter?.description) fill.description = openGraph.description || description || undefined;
    if (!twitter?.images?.length) fill.images = openGraph.images;
    if (Object.keys(fill).length > 0) {
      const part = resolveTwitter(fill as never, metadataBase, context, null);
      twitter = twitter
        ? {
            ...twitter,
            ...('title' in fill && { title: part?.title ?? twitter.title }),
            ...('description' in fill && { description: part?.description }),
            ...('images' in fill && { images: part?.images }),
          }
        : part;
    }
  }
  const html = renderToStaticMarkup(
    <>
      <OpenGraphMetadata openGraph={openGraph} />
      <TwitterMetadata twitter={twitter} />
    </>,
  );
  const doc = new JSDOM(`<!doctype html><head>${html}</head>`).window.document;
  return maskFileImage(
    [...doc.querySelectorAll('meta')].map((m) => [
      m.getAttribute('property') ?? m.getAttribute('name') ?? '',
      m.getAttribute('content') ?? '',
    ]),
  );
}

describe('each page keeps production’s share tags (og: and twitter:)', () => {
  it('the fixture read them: every page has an og:title and a twitter:card', () => {
    expect(fixture.socialCommit).toMatch(/^[0-9a-f]{40}$/);
    for (const [path, prod] of Object.entries(fixture.pages)) {
      const keys = prod.social.map(([k]) => k);
      expect(keys, path).toContain('og:title');
      expect(keys, path).toContain('twitter:card');
    }
  });

  for (const [path, prod] of Object.entries(fixture.pages)) {
    it(path, async () => {
      productionSwitches();
      const page = await loadPage(path, 'on');
      const head = headFromMetadata(page.meta, rootMetadata, ORIGIN);
      const built = await socialTags(page.meta, path, head.title, head.descriptions[0] ?? null);
      expect(built, `${path} og: and twitter:`).toEqual(maskFileImage(prod.social));
    });
  }
});

describe('the sitemap', () => {
  it('lists the blog set with production’s entries', async () => {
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
