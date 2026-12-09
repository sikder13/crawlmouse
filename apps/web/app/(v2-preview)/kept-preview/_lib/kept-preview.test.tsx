/**
 * The kept-page previews the visual harness screenshots (CC-36 D3): one render for each page in
 * the index, each a page whose address is rewritten to a kept target, each drawn in the v2 shell.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rewriteOf } from '@/lib/v2/rewrites';
import { KEPT_PREVIEW_INDEX } from './kept-index';
import { KEPT_RENDERS } from './kept-renders';
import { KeptShell } from '../../../(v2-kept)/_lib/KeptShell';

vi.mock('next/navigation', async (actual) => ({
  ...(await actual<typeof import('next/navigation')>()),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} }),
}));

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
      expect(markup).toContain('data-v1-content=""');
      expect(markup.match(/<h1[\s>]/g)).toHaveLength(1);
    },
    60_000,
  );

  // F-265: a preview carries the v2 tone exactly when its target does (kept-pages.test.tsx).
  const TONED = new Set(['author', 'blog', 'blog-research', 'blog-post', 'guides']);
  it.each(KEPT_PREVIEW_INDEX)(
    '$v1: its preview carries the v2 tone only for the blog, guides and author pages',
    async (p) => {
      const markup = renderToStaticMarkup(<>{await KEPT_RENDERS[p.slug]!()}</>);
      expect((markup.match(/data-v1-tone="v2"/g) ?? []).length).toBe(TONED.has(p.slug) ? 1 : 0);
    },
    60_000,
  );
});

// The harness photographs the preview, so a preview drawn differently from the page it stands for
// leaves the shipped page unphotographed: /bot moved to the long-form template while its preview
// kept the plain shell, and every baseline still passed. Each page whose target takes no route
// parameters is compared with that target's own render; the author page and the blog post take a
// slug, so their previews are not compared here.
const NEEDS_PARAMS = new Set(['author', 'blog-post']);
type Target = { default: () => unknown };
const TARGETS: Record<string, () => Promise<Target>> = {
  'ai-readiness-checker': () => import('../../../(v2-kept)/v2-kept/ai-readiness-checker/page'),
  blog: () => import('../../../(v2-kept)/v2-kept/blog/page'),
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
const COMPARED = KEPT_PREVIEW_INDEX.filter((p) => !NEEDS_PARAMS.has(p.slug));

describe('each kept preview is its target as served', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('names a target for every page in the index that takes no route parameters', () => {
    expect(Object.keys(TARGETS).sort()).toEqual(COMPARED.map((p) => p.slug).sort());
  });

  it.each(COMPARED)(
    '$v1: the preview renders what its kept target renders',
    async (p) => {
      vi.stubEnv('V2_CHECKS_PUBLIC', '1');
      const target = await TARGETS[p.slug]!();
      const served = renderToStaticMarkup(<>{(await target.default()) as React.ReactNode}</>);
      const preview = renderToStaticMarkup(<>{await KEPT_RENDERS[p.slug]!()}</>);
      expect(preview).toBe(served);
    },
    60_000,
  );
});

// tests/visual/finish.spec.ts places a Button in a kept page's v1 body to prove it keeps Plex Sans
// where the body is Geist. Only an untoned kept page (`keptPage`, no tone) has that body: when #341
// moved /bot into the legal shell, the spec found no Geist body and failed in CI (#346, run
// 48262849340, shard 2/1). The pages it opens must stay untoned kept pages.
describe('the kept page finish.spec.ts measures a Button on', () => {
  const spec = readFileSync(
    join(__dirname, '../../../../../../tests/visual/finish.spec.ts'),
    'utf8',
  );
  const slugs = [...spec.matchAll(/['"`]\/kept-preview\/([a-z0-9-]+)['"`]/g)].map((m) => m[1]!);

  it('is named in the spec', () => {
    expect(slugs.length).toBeGreaterThan(0);
  });

  it.each(slugs)(
    '/kept-preview/%s is an untoned kept page, whose body is v1’s Geist',
    async (slug) => {
      const page = (await KEPT_RENDERS[slug]!()) as ReactElement<{ tone?: unknown }>;
      expect(page.type).toBe(KeptShell);
      expect(page.props.tone).toBeUndefined();
    },
  );
});
