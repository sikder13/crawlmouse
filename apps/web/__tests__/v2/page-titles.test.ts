/**
 * The signed-in pages name themselves (Q1, pages-free-pro): without a title of their own they inherit
 * the root layout's default, which is v1's "Crawlmouse — Grade your site's internal linking".
 * /dashboard is served by /dashboard/v2 when V2_CHECKS_PUBLIC is on; v1's own file is held byte for byte
 * by app/dashboard/v2/page.test.tsx and keeps the old title on the v1 path.
 */
import { describe, expect, it } from 'vitest';

describe('signed-in pages carry their own title, not the root layout’s v1 default', () => {
  it.each([
    ['/dashboard/v2', () => import('@/app/dashboard/v2/page'), 'Dashboard'],
    ['/sites/{id}', () => import('@/app/sites/[id]/page'), 'Site'],
  ] as const)(
    '%s',
    async (_route, load, title) => {
      const { metadata } = (await load()) as { metadata: { title?: unknown; robots?: unknown } };
      expect(metadata.title).toBe(title);
      // Still never indexed.
      expect(metadata.robots).toMatchObject({ index: false });
      // The pages' module graphs are large; the first import can take several seconds.
    },
    60_000,
  );
});
