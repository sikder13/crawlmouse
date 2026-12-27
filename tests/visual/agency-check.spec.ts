import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from './pw';
import { SCHEMES, fitViewportToPage, openPreview, settleAnimations } from './pages';
import { textThatDoesNotFit } from './fit';

/**
 * Issue #536: the client matrix, the client page and client reports in their empty, loading, error
 * and filled states, at 1280, 390 and 1920 px, light and dark. The harness runs it in Chromium;
 * agency-check.config.ts runs it in Chromium and Firefox and keeps a screenshot of each state.
 */
const STATES = [
  { name: 'matrix-filled', path: '/v2-preview/screens/agency' },
  { name: 'matrix-empty', path: '/v2-preview/screens/agency/no-client' },
  { name: 'matrix-first-check', path: '/v2-preview/screens/agency/first-check' },
  { name: 'client-filled', path: '/v2-preview/screens/agency/client' },
  { name: 'client-empty', path: '/v2-preview/screens/agency/client/clean' },
  { name: 'reports-filled', path: '/v2-preview/screens/agency/reports/states' },
  { name: 'reports-forms', path: '/v2-preview/screens/agency/reports/change' },
  { name: 'reports-empty', path: '/v2-preview/screens/agency/reports/empty' },
  // The matrix and client reports load as the list skeleton, the client page as the detail one;
  // the three share one error screen (app/agency/**/loading.tsx and error.tsx).
  { name: 'loading-matrix-reports', path: '/v2-preview/screens/loading/list' },
  { name: 'loading-client', path: '/v2-preview/screens/loading/detail' },
  { name: 'error', path: '/v2-preview/screens/error/segment' },
] as const;

const SIZES = [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
  { width: 1920, height: 1080 },
] as const;

const AXE = readFileSync(
  fileURLToPath(new URL('../../apps/web/node_modules/axe-core/axe.min.js', import.meta.url)),
  'utf8',
);

/** Each table's scroll region: whether it scrolls, and how opaque the shade at its far edge is. */
async function tables(page: Page) {
  return page.locator('main table').evaluateAll((all) =>
    all.map((t) => {
      const region = t.closest('[data-v2-scroll-region]')!;
      const shade = region.parentElement!.querySelector(':scope > span[aria-hidden]:last-child');
      return {
        table: t.getAttribute('aria-label'),
        scrolls: region.scrollWidth > region.clientWidth + 1,
        shade: shade ? Number(getComputedStyle(shade).opacity) : 0,
      };
    }),
  );
}

/** What the fit check does not read: a field's value, a button's inner room, a skeleton's edges. */
async function crowded(page: Page) {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const i of document.querySelectorAll<HTMLInputElement>('main input:not([type=hidden])')) {
      if (i.scrollWidth > i.clientWidth + 1) out.push(`field ${i.name} cuts off its value`);
    }
    for (const b of document.querySelectorAll('main :is(a, button)')) {
      const box = b.getBoundingClientRect();
      // A Button is inline-flex, which computes to flex inside a flex parent; a text link is inline.
      if (!getComputedStyle(b).display.endsWith('flex') || box.height === 0) continue;
      // Its own text only: the words a screen reader alone gets are a child, out of sight.
      for (const n of b.childNodes) {
        if (n.nodeType !== Node.TEXT_NODE) continue;
        const text = document.createRange();
        text.selectNodeContents(n);
        const t = text.getBoundingClientRect();
        if (t.top - box.top < 4 || box.bottom - t.bottom < 4)
          out.push(`button "${b.textContent}" has no room above or below its text`);
      }
    }
    for (const bar of document.querySelectorAll('[data-v2-skeleton] [data-v2-skeleton-bar]')) {
      const card = bar.closest('[data-v2-card]')?.getBoundingClientRect();
      const r = bar.getBoundingClientRect();
      if (card && (r.left - card.left < 8 || card.right - r.right < 8))
        out.push('a loading bar touches the edge of its card');
    }
    return [...new Set(out)];
  });
}

async function axeViolations(page: Page) {
  await page.evaluate(AXE);
  return page.evaluate(async () => {
    const axe = (
      window as unknown as {
        axe: {
          run: (
            root: Element,
            o: object,
          ) => Promise<{ violations: { id: string; nodes: { html: string }[] }[] }>;
        };
      }
    ).axe;
    const root = document.querySelector('[data-v2-shell]')!;
    const { violations } = await axe.run(root, { resultTypes: ['violations'] });
    return violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 120)).join(' | ')}`,
    );
  });
}

for (const { width, height } of SIZES) {
  for (const scheme of SCHEMES) {
    test.describe(`agency screens ${width}px ${scheme}`, () => {
      test.use({ viewport: { width, height }, colorScheme: scheme });

      for (const s of STATES) {
        test(s.name, async ({ page, browserName }, info) => {
          const errors: string[] = [];
          page.on('pageerror', (e) => errors.push(e.message));
          await openPreview(page, s.path);
          // Northwind's owner has saved Dark, which outranks the device's scheme: without this its
          // screens are dark in both passes.
          await page.evaluate(
            (t) => document.documentElement.setAttribute('data-theme', t),
            scheme,
          );
          await settleAnimations(page);
          expect(
            await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme),
          ).toBe(scheme);

          const wide = await page.evaluate(
            () => document.documentElement.scrollWidth - window.innerWidth,
          );
          expect.soft(wide, 'the page scrolls sideways').toBeLessThanOrEqual(0);
          expect.soft(await textThatDoesNotFit(page), 'text that does not fit').toEqual([]);

          expect.soft(await crowded(page), 'text or bars with no room').toEqual([]);

          const found = await tables(page);
          if (width > 390) {
            expect
              .soft(
                found.filter((t) => t.scrolls),
                'a table wider than its card on a desktop',
              )
              .toEqual([]);
          }
          // A table that continues past its card says so at the edge (Table's `shade`).
          expect
            .soft(
              found.filter((t) => t.scrolls && t.shade !== 1),
              'a table that scrolls with no shade at its edge',
            )
            .toEqual([]);

          expect.soft(await axeViolations(page), 'axe').toEqual([]);
          expect.soft(errors, 'uncaught errors').toEqual([]);

          const dir = info.config.metadata.agencyShots as string | undefined;
          if (dir) {
            await fitViewportToPage(page);
            await page.screenshot({
              path: `${dir}/${s.name}-${browserName}-${width}-${scheme}.png`,
              // The dev server's own badge is not part of the page.
              style: 'nextjs-portal { display: none }',
            });
          }
        });
      }
    });
  }
}
