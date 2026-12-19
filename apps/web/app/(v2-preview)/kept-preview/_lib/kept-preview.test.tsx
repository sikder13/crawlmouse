/**
 * The kept-page previews the visual harness screenshots (CC-36 D3): one render for each page in
 * the index, each a page whose address is rewritten to a kept target, each drawn in the v2 shell.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rewriteOf } from '@/lib/v2/rewrites';
import { KEPT_PREVIEW_INDEX } from './kept-index';
import { KEPT_RENDERS } from './kept-renders';

vi.mock('next/navigation', async (actual) => ({
  ...(await actual<typeof import('next/navigation')>()),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} }),
}));

/** Issue #424: the blog, research, post, guides and author pages, drawn natively on v2. */
const NATIVE_V2 = new Set(['author', 'blog', 'blog-research', 'blog-post', 'guides']);
/** Issue #425: the checker, status, legal, bot and takedown pages, drawn natively on v2. */
const NATIVE_PAGES = new Set([
  'ai-readiness-checker',
  'status',
  'privacy',
  'terms',
  'aup',
  'subprocessors',
  'bot',
  'takedown',
]);

describe('the kept-page previews', () => {
  it('has one render for each page in the index, and no other', () => {
    expect(Object.keys(KEPT_RENDERS).sort()).toEqual(KEPT_PREVIEW_INDEX.map((p) => p.slug).sort());
  });

  it.each(KEPT_PREVIEW_INDEX)(
    '$v1 is a kept page, and its preview is drawn in the v2 shell',
    async (p) => {
      expect(rewriteOf(p.v1)?.to).toBe(`/v2-kept${p.v1}`);
      const markup = renderToStaticMarkup(<>{await KEPT_RENDERS[p.slug]!()}</>);
      expect(markup).toContain('data-v2-shell=""');
      // A native v2 page has its own content wrapper, not v1's; every kept preview is native now.
      expect(NATIVE_V2.has(p.slug) || NATIVE_PAGES.has(p.slug)).toBe(true);
      expect(markup).toContain(
        NATIVE_V2.has(p.slug) ? 'data-v2-blog-content=""' : 'data-v2-native=""',
      );
      expect(markup).not.toContain('data-v1-content');
      expect(markup.match(/<h1[\s>]/g)).toHaveLength(1);
    },
    60_000,
  );

  // F-265's tone was for v1's markup on the blog pages; issue #424 drew them natively, so no
  // preview carries it (kept-pages.test.tsx holds the same of the targets).
  it.each(KEPT_PREVIEW_INDEX)(
    '$v1: its preview carries no v2 tone',
    async (p) => {
      const markup = renderToStaticMarkup(<>{await KEPT_RENDERS[p.slug]!()}</>);
      expect(markup).not.toContain('data-v1-tone');
    },
    60_000,
  );
});

// The harness photographs the preview, so a preview drawn differently from the page it stands for
// leaves the shipped page unphotographed: /bot moved to the long-form template while its preview
// kept the plain shell, and every baseline still passed. Each page is compared with its target's
// own render; the author page and the blog post are given the slug their preview draws.
const PARAMS: Record<string, { slug: string }> = {
  author: { slug: 'udaay-sikder' },
  'blog-post': { slug: 'orphan-pages' },
};
type Target = { default: (props: never) => unknown };
const TARGETS: Record<string, () => Promise<Target>> = {
  'ai-readiness-checker': () => import('../../../(v2-kept)/v2-kept/ai-readiness-checker/page'),
  author: () => import('../../../(v2-kept)/v2-kept/authors/[slug]/page'),
  blog: () => import('../../../(v2-kept)/v2-kept/blog/page'),
  'blog-post': () => import('../../../(v2-kept)/v2-kept/blog/[slug]/page'),
  'blog-research': () => import('../../../(v2-kept)/v2-kept/blog/research/page'),
  bot: () => import('../../../(v2-kept)/v2-kept/bot/page'),
  guides: () => import('../../../(v2-kept)/v2-kept/guides/page'),
  status: () => import('../../../(v2-kept)/v2-kept/status/page'),
  takedown: () => import('../../../(v2-kept)/v2-kept/takedown/page'),
  privacy: () => import('../../../(v2-kept)/v2-kept/privacy/page'),
  terms: () => import('../../../(v2-kept)/v2-kept/terms/page'),
  aup: () => import('../../../(v2-kept)/v2-kept/aup/page'),
  subprocessors: () => import('../../../(v2-kept)/v2-kept/subprocessors/page'),
};
const COMPARED = KEPT_PREVIEW_INDEX;

describe('each kept preview is its target as served', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('names a target for every page in the index', () => {
    expect(Object.keys(TARGETS).sort()).toEqual(COMPARED.map((p) => p.slug).sort());
  });

  it.each(COMPARED)(
    '$v1: the preview renders what its kept target renders',
    async (p) => {
      vi.stubEnv('V2_CHECKS_PUBLIC', '1');
      const target = await TARGETS[p.slug]!();
      const props = { params: Promise.resolve(PARAMS[p.slug] ?? {}) } as never;
      const served = renderToStaticMarkup(<>{(await target.default(props)) as React.ReactNode}</>);
      const preview = renderToStaticMarkup(<>{await KEPT_RENDERS[p.slug]!()}</>);
      expect(preview).toBe(served);
    },
    60_000,
  );
});

// tests/visual/finish.spec.ts opens kept previews by slug: each must be one this preview serves,
// or the spec measures a 404. (It once needed an untoned page too; it now builds its Geist body.)
describe('the kept pages finish.spec.ts opens', () => {
  const spec = readFileSync(
    join(__dirname, '../../../../../../tests/visual/finish.spec.ts'),
    'utf8',
  );
  const slugs = [...spec.matchAll(/['"`]\/kept-preview\/([a-z0-9-]+)['"`]/g)].map((m) => m[1]!);

  it('is named in the spec', () => {
    expect(slugs.length).toBeGreaterThan(0);
  });

  it.each(slugs)('/kept-preview/%s is a kept preview', (slug) => {
    expect(Object.hasOwn(KEPT_RENDERS, slug)).toBe(true);
  });
});
