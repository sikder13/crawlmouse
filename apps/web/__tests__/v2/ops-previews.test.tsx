/**
 * The CC-33 previews render, each with the number of orange elements its registry row states: none
 * on the help centre, which asks nothing of the reader, and "Try again" on the error screen.
 */
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/registry';

const PAGES = {
  '/v2-preview/screens/help': () => import('../../app/(v2-preview)/v2-preview/screens/help/page'),
  '/v2-preview/screens/help-article': () =>
    import('../../app/(v2-preview)/v2-preview/screens/help-article/page'),
  '/v2-preview/screens/error': () => import('../../app/(v2-preview)/v2-preview/screens/error/page'),
  '/v2-preview/screens/error/segment': () =>
    import('../../app/(v2-preview)/v2-preview/screens/error/segment/page'),
} as const;

/** U-1's loading previews: one per skeleton shape, each the shape its segments' loading.tsx draws. */
const LOADING = {
  '/v2-preview/screens/loading/list': [
    'list',
    () => import('../../app/(v2-preview)/v2-preview/screens/loading/list/page'),
  ],
  '/v2-preview/screens/loading/detail': [
    'detail',
    () => import('../../app/(v2-preview)/v2-preview/screens/loading/detail/page'),
  ],
  '/v2-preview/screens/loading/settings': [
    'settings',
    () => import('../../app/(v2-preview)/v2-preview/screens/loading/settings/page'),
  ],
  '/v2-preview/screens/loading/document': [
    'document',
    () => import('../../app/(v2-preview)/v2-preview/screens/loading/document/page'),
  ],
} as const;

describe.each(Object.entries(LOADING))('%s', (path, [shape, load]) => {
  it('draws the skeleton in its shape, busy, with no orange element and no heading', async () => {
    const row = PREVIEWS.find((p) => p.path === path)!;
    expect(row).toMatchObject({ kind: 'screen', orange: 0 });
    const { default: Page } = await load();
    const html = renderToStaticMarkup((Page as () => ReactElement)());
    expect(html).toContain(`data-v2-skeleton="${shape}"`);
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toMatch(/data-v2-primary=""|<h1/);
  });
});

describe.each(Object.entries(PAGES))('%s', (path, load) => {
  it('renders one h1 and the orange elements its row states', async () => {
    const row = PREVIEWS.find((p) => p.path === path)!;
    expect(row).toBeDefined();
    const { default: Page } = await load();
    const html = renderToStaticMarkup((Page as () => ReactElement)());
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect((html.match(/data-v2-primary=""/g) ?? []).length).toBe(row.orange ?? 1);
  });
});
