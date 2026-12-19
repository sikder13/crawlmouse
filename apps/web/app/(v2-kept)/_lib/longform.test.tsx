/**
 * Lane L (note 142): the legal pages, /bot and /takedown on D2's long-form template
 * (research/v2-longform.html, research/handoff/footer-pages.md §1), read from the rendered page.
 * The words, headings and links are pinned against v1 in kept-pages.test.tsx; this file pins what
 * the template adds and drops. Since issue #425 the served pages are drawn natively
 * (`components/v2/screens/legal`), not converted from v1's markup.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { slug } from '@/components/v2/longform/toc';
import { RAIL_FROM } from '@/components/v2/screens/legal/LongformScreen';

vi.mock('next/navigation', async (actual) => ({
  ...(await actual<typeof import('next/navigation')>()),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

type Page = () => Promise<{ default: () => ReactNode }>;
const PAGES: [string, Page][] = [
  ['/privacy', () => import('../v2-kept/privacy/page')],
  ['/terms', () => import('../v2-kept/terms/page')],
  ['/aup', () => import('../v2-kept/aup/page')],
  ['/subprocessors', () => import('../v2-kept/subprocessors/page')],
  ['/bot', () => import('../v2-kept/bot/page')],
  ['/takedown', () => import('../v2-kept/takedown/page')],
];

async function docOf(page: Page): Promise<Document> {
  const mod = await page();
  const html = renderToStaticMarkup(<>{mod.default()}</>);
  return new JSDOM(`<body>${html}</body>`).window.document;
}

const words = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

beforeEach(() => vi.stubEnv('V2_CHECKS_PUBLIC', '1'));
afterEach(() => vi.unstubAllEnvs());

describe.each(PAGES)('%s on the long-form template', (_path, page) => {
  it('renders without a React warning (a key the walk passes on, a nesting it breaks)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await docOf(page);
      expect(error.mock.calls.map((c) => String(c[0]))).toEqual([]);
    } finally {
      error.mockRestore();
    }
  });

  it('has one main, under the shell, holding the title as its first heading', async () => {
    const doc = await docOf(page);
    const mains = doc.querySelectorAll('main');
    expect(mains).toHaveLength(1);
    expect(mains[0]!.closest('[data-v2-longform]')).not.toBeNull();
    expect(mains[0]!.querySelector('h1')).toBe(mains[0]!.querySelector('h1, h2, h3'));
  });

  it('keeps none of v1’s utility classes inside the page', async () => {
    const doc = await docOf(page);
    const main = doc.querySelector('main')!;
    // v1's classes: every one of these appears on at least one of the six v1 pages.
    const v1 = /\b(text-ink|font-display|text-peach|bg-oat|space-y-|mt-\d|list-disc|max-w-)/;
    const classed = [...main.querySelectorAll('[class]')].filter((el) => v1.test(el.className));
    expect(classed.map((el) => `${el.tagName} ${el.className}`)).toEqual([]);
  });

  it('gives each section heading an id made from its words, once', async () => {
    const doc = await docOf(page);
    const h2s = [...doc.querySelectorAll('main h2')];
    const ids = h2s.map((h) => h.id);
    expect(ids).toEqual(h2s.map((h) => slug(words(h))));
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it(`has the contents rail and its disclosure exactly when it has ${RAIL_FROM} or more sections`, async () => {
    const doc = await docOf(page);
    const h2s = [...doc.querySelectorAll('main h2')];
    const rail = doc.querySelector('[data-v2-contents="rail"]');
    const disclosure = doc.querySelector('[data-v2-contents="disclosure"]');
    if (h2s.length < RAIL_FROM) {
      expect(rail).toBeNull();
      expect(disclosure).toBeNull();
      return;
    }
    const want = h2s.map((h) => `#${h.id} ${words(h)}`);
    const listed = (el: Element) =>
      [...el.querySelectorAll('a')].map((a) => `${a.getAttribute('href')} ${words(a)}`);
    expect(listed(rail!)).toEqual(want);
    expect(listed(disclosure!)).toEqual(want);
    // The rail sits beside the article, outside main; the disclosure sits under the title, shut.
    expect(rail!.closest('main')).toBeNull();
    expect(rail!.getAttribute('aria-label')).toBe('On this page');
    expect(disclosure!.tagName).toBe('DETAILS');
    expect(disclosure!.hasAttribute('open')).toBe(false);
    expect(words(disclosure!.querySelector('summary'))).toBe(`On this page (${h2s.length})`);
    const header = doc.querySelector('main > header')!;
    expect(header.nextElementSibling).toBe(disclosure);
  });
});

describe.each(PAGES.filter(([p]) => !['/bot', '/takedown'].includes(p)))(
  '%s: the date line',
  (_path, page) => {
    it('is production’s line, under the title, in the header', async () => {
      const doc = await docOf(page);
      const line = doc.querySelector('main > header > [data-v2-updated]');
      expect(words(line)).toBe('Last updated: 2026-06-07 · Version 1.0');
      expect(line!.previousElementSibling!.tagName).toBe('H1');
    });
  },
);

describe('/subprocessors: the vendor list (issue #425)', () => {
  it('is one v2 table at every width, each vendor a row, scrolling in its own region', async () => {
    const doc = await docOf(PAGES[3]![1]);
    const tables = doc.querySelectorAll('main table');
    expect(tables).toHaveLength(1);
    const table = tables[0]!;
    expect(table.getAttribute('aria-label')).toBe('Subprocessors');
    expect([...table.querySelectorAll('thead th')].map(words)).toEqual([
      'Subprocessor',
      'Purpose',
      'Data',
      'Region',
    ]);
    const { SUBPROCESSORS } = await import('@/lib/legal/subprocessors');
    const rows = [...table.querySelectorAll('tbody tr')].map((tr) =>
      [...tr.children].map((c) => words(c)),
    );
    expect(rows).toEqual(SUBPROCESSORS.map((s) => [s.name, s.purpose, s.data, s.region]));
    expect(rows.length).toBeGreaterThan(5);
    // The region the table scrolls in on a phone: it joins the tab order, named, once it overflows.
    expect(table.closest('[data-v2-scroll-region]')).not.toBeNull();
    // v1's phone cards are gone: the rows are not drawn twice.
    expect(doc.querySelector('main dl')).toBeNull();
  });
});

describe('/bot', () => {
  it('puts its first paragraph under the title as the lead, and boxes its sections', async () => {
    const doc = await docOf(PAGES[4]![1]);
    const lead = doc.querySelector('main > header > p')!;
    expect(words(lead)).toMatch(/^Hi — if you’re reading this/);
    const boxes = [...doc.querySelectorAll('main [class*="box"]')];
    expect(boxes.map((b) => words(b.querySelector('h2')))).toEqual([
      'What is it?',
      'How we crawl',
      'Block us?',
      'Takedown a report about your site',
    ]);
  });
});

describe('/takedown', () => {
  it('ties each label to its field, as production does not', async () => {
    const doc = await docOf(PAGES[5]![1]);
    const labels = [...doc.querySelectorAll('main form label')];
    expect(labels.map((l) => words(l))).toEqual(['Domain', 'Your email', 'Reason']);
    for (const label of labels) {
      const field = doc.getElementById(label.getAttribute('for')!);
      expect(field?.matches('input, textarea')).toBe(true);
    }
  });
});
