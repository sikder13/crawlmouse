/**
 * The blog, research, author and guides pages on the v2 design (v2r D2, `v2-blog.html`, hand-off
 * footer-pages.md §2). A restyle only: every word, title and heading stays as it was.
 * `kept-pages.test.tsx` holds each page's markup equal to v1's, inside the v2 shell; this file holds
 * what the restyle adds: the frame each page is drawn in, the structure its stylesheet relies on,
 * read from the real pages, and the design's values in the stylesheet, read from the file so a
 * changed value fails here.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allPostSlugs, postsByAuthor, postsNewestFirst, postsWithTag } from '../../lib/blog/posts';
import { CLUSTERS } from '../../lib/blog/clusters';

vi.mock('next/navigation', async (actual) => ({
  ...(await actual<typeof import('next/navigation')>()),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

beforeEach(() => vi.stubEnv('V2_CHECKS_PUBLIC', '1'));
afterEach(() => vi.unstubAllEnvs());

const SHEET = 'app/(v2-kept)/_lib/BlogShell.module.css';
const sheet = () => readFileSync(join(__dirname, '../..', SHEET), 'utf8');

/** The declarations of the first rule whose selector list is exactly `selector`, in `scope`. */
function rule(text: string, selector: string, scope = ''): Record<string, string> {
  let body = text;
  if (scope) {
    // The block that opens with `scope`, to its matching brace, and nothing after it.
    const at = text.indexOf(scope);
    expect(at, `${scope} is in the stylesheet`).toBeGreaterThanOrEqual(0);
    const open = text.indexOf('{', at);
    let depth = 0;
    let end = open;
    for (; end < text.length; end++) {
      if (text[end] === '{') depth++;
      else if (text[end] === '}' && --depth === 0) break;
    }
    body = text.slice(open + 1, end);
  }
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  const m = new RegExp(`(?:^|[}\\n])\\s*${esc}\\s*\\{([^}]*)\\}`).exec(body);
  expect(m, `a rule for "${selector}"${scope ? ` in ${scope}` : ''}`).not.toBeNull();
  return Object.fromEntries(
    m![1]!
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]),
  );
}

/** A CSS-module class by its local name, however the test build stamps it (`_post_1a2b3`). */
const mod = (name: string) => new RegExp(`(^|[\\s_])${name}(_|\\s|$)`);

const PHONE = '@media (max-width: 560px)';
const ONE_COLUMN = '@media (max-width: 879px)';

const params = (slug: string) => ({ params: Promise.resolve({ slug }) });

/** Each page's kept target, as the rewrite serves it. */
const TARGETS = {
  '/blog': async () => (await import('../../app/(v2-kept)/v2-kept/blog/page')).default(),
  '/blog/research': async () =>
    (await import('../../app/(v2-kept)/v2-kept/blog/research/page')).default(),
  '/guides': async () => (await import('../../app/(v2-kept)/v2-kept/guides/page')).default(),
  author: async (slug: string) =>
    (await import('../../app/(v2-kept)/v2-kept/authors/[slug]/page')).default(params(slug)),
  post: async (slug: string) =>
    (await import('../../app/(v2-kept)/v2-kept/blog/[slug]/page')).default(params(slug)),
};

async function docOf(node: ReactNode | Promise<ReactNode>): Promise<Document> {
  return new JSDOM(renderToStaticMarkup(<>{await node}</>)).window.document;
}

/** The frame a page is drawn in: the kind it names, around v2's shell and v1's content. */
function frameOf(doc: Document, kind: 'index' | 'guides' | 'post'): Element {
  const frames = doc.querySelectorAll('[data-v2-blog]');
  expect(frames).toHaveLength(1);
  const frame = frames[0]!;
  expect(frame.getAttribute('data-v2-blog')).toBe(kind);
  expect(frame.className).toMatch(mod('frame'));
  expect(frame.className).toMatch(mod(kind));
  // The content wrapper is KeptShell's, unchanged, directly under the shell.
  expect(
    frame.querySelectorAll('[data-v2-shell] > [data-v1-content][data-v1-tone="v2"]'),
  ).toHaveLength(1);
  return frame;
}

const AUTHORS = ['udaay-sikder', 'samia-zaman'];

describe('the index pages', () => {
  const cases: [string, () => Promise<ReactNode>, () => string[]][] = [
    ['/blog', TARGETS['/blog'], () => postsNewestFirst().map((p) => p.slug)],
    [
      '/blog/research',
      TARGETS['/blog/research'],
      () => postsWithTag('research').map((p) => p.slug),
    ],
    ...AUTHORS.map((slug): [string, () => Promise<ReactNode>, () => string[]] => [
      `/authors/${slug}`,
      () => TARGETS.author(slug),
      () => postsByAuthor(slug).map((p) => p.slug),
    ]),
  ];

  it.each(cases)(
    '%s is drawn in the index frame: a header, then one card per post, the newest first',
    async (_path, target, slugs) => {
      const doc = await docOf(target());
      frameOf(doc, 'index');
      const main = doc.querySelector('[data-v1-content] main')!;
      // The stylesheet reaches the header, the card list and each card's one link by position.
      expect(main.querySelector(':scope > header > h1')).not.toBeNull();
      const cards = [...main.querySelectorAll(':scope > ul > li')];
      expect(cards.map((li) => li.querySelector(':scope > a')!.getAttribute('href'))).toEqual(
        slugs().map((s) => `/blog/${s}`),
      );
      // The first card is drawn wide: it is the newest post.
      for (const li of cards) {
        const link = li.querySelector(':scope > a')!;
        expect([...link.children].map((el) => el.tagName)).toEqual(['H2', 'DIV', 'P', 'SPAN']);
        // A topic link sits under the card's link, outside it.
        for (const p of li.querySelectorAll(':scope > p')) expect(p.closest('a')).toBeNull();
      }
    },
    60_000,
  );

  it('draws the index header and cards at the design’s sizes', () => {
    const css = sheet();
    expect(rule(css, '.index [data-v1-content] h1')).toMatchObject({
      'font-size': '40px',
      'line-height': '1.1',
      'letter-spacing': '-0.02em',
    });
    expect(rule(css, '.index [data-v1-content] main > header')).toMatchObject({
      'text-align': 'left',
      'max-width': '60ch',
    });
    expect(rule(css, '.index [data-v1-content] main > ul')).toMatchObject({
      display: 'grid',
      'grid-template-columns': 'repeat(2, minmax(0, 1fr))',
      gap: '20px',
      'list-style': 'none',
    });
    expect(rule(css, '.index [data-v1-content] main > ul > li')).toMatchObject({
      background: 'var(--v2-s1)',
      border: '1px solid var(--v2-line)',
      'border-radius': '8px',
      'box-shadow': 'var(--v2-card-shadow)',
    });
    // The newest post spans the row; the rest sit two to a row.
    expect(rule(css, '.index [data-v1-content] main > ul > li:first-child')).toMatchObject({
      'grid-column': '1 / -1',
    });
    expect(rule(css, '.index [data-v1-content] main > ul > li > a > h2')).toMatchObject({
      'font-size': '21px',
    });
    expect(rule(css, '.index [data-v1-content] main > ul > li:first-child > a > h2')).toMatchObject(
      { 'font-size': '28px' },
    );
    expect(rule(css, '.index [data-v1-content] main > ul > li > a > div')).toMatchObject({
      'font-family': 'var(--v2-font-mono)',
      'font-size': '13px',
      color: 'var(--v2-mut)',
    });
    expect(rule(css, '.index [data-v1-content] main > ul > li > a > span')).toMatchObject({
      'margin-top': 'auto',
      color: 'var(--v2-sec)',
    });
  });

  it('gives the whole card the hover, and underlines its “Read more”', () => {
    const css = sheet();
    expect(rule(css, '.index [data-v1-content] main > ul > li:hover')).toMatchObject({
      'border-color': 'var(--v2-ctl)',
    });
    expect(rule(css, '.index [data-v1-content] main > ul > li > a:hover > span')).toMatchObject({
      'text-decoration': 'underline',
    });
  });

  it('stacks the cards under 880px, and tightens them on a phone', () => {
    const css = sheet();
    expect(rule(css, '.index [data-v1-content] main > ul', ONE_COLUMN)).toMatchObject({
      'grid-template-columns': 'minmax(0, 1fr)',
    });
    expect(rule(css, '.index [data-v1-content] h1', PHONE)).toMatchObject({ 'font-size': '30px' });
    expect(rule(css, '.index [data-v1-content] main > ul > li > a', PHONE)).toMatchObject({
      padding: '20px 18px 16px',
    });
  });
});

describe('/guides', () => {
  it('is drawn in the guides frame, each topic a section with its production id', async () => {
    const doc = await docOf(TARGETS['/guides']());
    frameOf(doc, 'guides');
    const main = doc.querySelector('[data-v1-content] main')!;
    const ids = [...main.querySelectorAll(':scope > section')].map((s) => s.id);
    // Every topic with a post is a section, by the id `/guides#<id>` links land on.
    expect(ids).toEqual(CLUSTERS.filter((c) => c.slugs.length > 0).map((c) => c.id));
    expect(ids).toContain('tool-alternatives');
    for (const section of main.querySelectorAll(':scope > section')) {
      expect([...section.children].map((el) => el.tagName)).toEqual(['H2', 'P', 'DIV']);
      for (const a of section.querySelectorAll(':scope > div > *')) {
        expect(a.tagName).toBe('A');
        expect(a.querySelectorAll(':scope > div > div')).toHaveLength(2);
      }
    }
    // The closing prompt is the last child of main.
    expect(main.lastElementChild!.tagName).toBe('DIV');
    expect(main.lastElementChild!.querySelectorAll(':scope > p')).toHaveLength(2);
  }, 60_000);

  it('draws each topic’s guides as cards two to a row, the whole card taking hover', () => {
    const css = sheet();
    expect(rule(css, '.guides [data-v1-content] main > section')).toMatchObject({
      'margin-top': '48px',
      'scroll-margin-top': '88px',
    });
    expect(rule(css, '.guides [data-v1-content] main > section > div')).toMatchObject({
      display: 'grid',
      'grid-template-columns': 'repeat(2, minmax(0, 1fr))',
      gap: '16px',
    });
    expect(
      rule(css, '.guides [data-v1-content] main > section > div > a:hover > div'),
    ).toMatchObject({ 'border-color': 'var(--v2-ctl)' });
    expect(rule(css, '.guides [data-v1-content] main > section > div', ONE_COLUMN)).toMatchObject({
      'grid-template-columns': 'minmax(0, 1fr)',
    });
    expect(rule(css, '.guides [data-v1-content] main > div:last-child')).toMatchObject({
      padding: '28px',
      'text-align': 'left',
      'max-width': '68ch',
    });
  });
});

describe('a post', () => {
  it.each(allPostSlugs())(
    '/blog/%s is drawn in the post frame, with the structure its stylesheet reaches',
    async (slug) => {
      const doc = await docOf(TARGETS.post(slug));
      frameOf(doc, 'post');
      const main = doc.querySelector('[data-v1-content] main')!;
      expect([...main.children].map((el) => el.tagName).slice(0, 3)).toEqual([
        'NAV',
        'ARTICLE',
        'ASIDE',
      ]);
      const prose = main.querySelector(':scope > article > .article-prose')!;
      expect(prose).not.toBeNull();
      // The quick answer is found by its place, a box whose first child is the uppercase label;
      // every box like that is a quick answer, and every quick answer is a box like that.
      const byText = [...prose.querySelectorAll('div')].filter(
        (d) => d.firstElementChild?.textContent === 'Quick answer',
      );
      const byPlace = [...prose.children].filter(
        (d) => d.tagName === 'DIV' && d.firstElementChild?.matches('div.uppercase'),
      );
      expect(byPlace).toEqual(byText);
      // A footnote mark opens a source the page has, by production's id.
      for (const a of prose.querySelectorAll('sup a[href^="#"]')) {
        const id = a.getAttribute('href')!.slice(1);
        expect(prose.querySelector(`ol#data > li#${id}`), id).not.toBeNull();
      }
      // A caption is its table's first child, so caption-side can put it under the table.
      for (const caption of prose.querySelectorAll('caption'))
        expect(caption.parentElement!.firstElementChild).toBe(caption);
    },
    60_000,
  );

  it('draws the title at 40px, 30px on a phone, and the byline as one quiet line', () => {
    const css = sheet();
    expect(rule(css, '.post [data-v1-content] h1')).toMatchObject({
      'font-size': '40px',
      'line-height': '1.1',
    });
    expect(rule(css, '.post [data-v1-content] h1', PHONE)).toMatchObject({ 'font-size': '30px' });
    expect(rule(css, '.post [data-v1-content] article > header > div')).toMatchObject({
      'font-size': '14px',
      color: 'var(--v2-mut)',
    });
  });

  it('draws the quick answer as a card with a blue left rule and its mono label', () => {
    const css = sheet();
    const qa =
      '.post [data-v1-content] :global(.article-prose) > div:has(> div:first-child:global(.uppercase))';
    expect(rule(css, qa)).toMatchObject({
      background: 'var(--v2-s1)',
      'border-left': '3px solid var(--v2-sec)',
      padding: '18px 20px',
    });
    expect(
      rule(
        css,
        '.post [data-v1-content] :global(.article-prose) > div > div:first-child:global(.uppercase)',
      ),
    ).toMatchObject({
      'font-family': 'var(--v2-font-mono)',
      'text-transform': 'uppercase',
      color: 'var(--v2-mut)',
    });
  });

  it('scrolls a table inside its own box, its caption under it, column heads in mono capitals', () => {
    const css = sheet();
    expect(rule(css, '.post [data-v1-content] :global(.article-prose) table')).toMatchObject({
      display: 'block',
      'overflow-x': 'auto',
      'max-width': '100%',
      border: '1px solid var(--v2-line)',
      'border-radius': '8px',
    });
    // A table in v1's scrolling wrapper stays a table; the wrapper is the scrolling box.
    expect(
      rule(css, '.post [data-v1-content] :global(.article-prose) > div:global(.overflow-x-auto)'),
    ).toMatchObject({ 'overflow-x': 'auto', border: '1px solid var(--v2-line)' });
    expect(
      rule(
        css,
        '.post [data-v1-content] :global(.article-prose) > div:global(.overflow-x-auto) > table',
      ),
    ).toMatchObject({ display: 'table', border: '0' });
    expect(rule(css, '.post [data-v1-content] :global(.article-prose) caption')).toMatchObject({
      'caption-side': 'bottom',
      'text-align': 'left',
    });
    expect(rule(css, '.post [data-v1-content] :global(.article-prose) thead th')).toMatchObject({
      'font-family': 'var(--v2-font-mono)',
      'text-transform': 'uppercase',
    });
    expect(rule(css, '.post [data-v1-content] :global(.article-prose) tbody th')).toMatchObject({
      'font-family': 'var(--v2-font-body)',
      'text-transform': 'none',
    });
  });

  it('marks footnotes in mono and lights the source a mark opens, below the top of the window', () => {
    const css = sheet();
    expect(rule(css, '.post [data-v1-content] :global(.article-prose) sup a')).toMatchObject({
      'font-family': 'var(--v2-font-mono)',
    });
    expect(
      rule(css, ".post [data-v1-content] :global(.article-prose) ol[id='data'] > li"),
    ).toMatchObject({
      'scroll-margin-top': '88px',
    });
    expect(
      rule(css, ".post [data-v1-content] :global(.article-prose) ol[id='data'] > li:target"),
    ).toMatchObject({
      background: 'var(--v2-s2)',
    });
  });

  it('keeps one orange button: a filled link in the article body is drawn neutral', () => {
    const css = sheet();
    expect(
      rule(css, '.post [data-v1-content] :global(.article-prose) a:global(.bg-peach)'),
    ).toMatchObject({
      background: 'transparent',
      color: 'var(--v2-fg)',
    });
  });
});

describe('every page of the set', () => {
  it('prints dark text on white without the shell’s header and footer, whatever the theme', () => {
    const css = sheet();
    expect(
      rule(
        css,
        '.frame [data-v2-shell] > header,\n  .frame [data-v2-shell] > [data-v2-footer]',
        '@media print',
      ),
    ).toMatchObject({ display: 'none' });
    expect(rule(css, '.frame [data-v2-shell]', '@media print')).toMatchObject({
      background: '#fff !important',
      'color-scheme': 'light !important',
    });
    expect(
      rule(css, '.frame [data-v1-content],\n  .frame [data-v1-content] *', '@media print'),
    ).toMatchObject({ color: '#13161b !important' });
  });

  it('hides nothing on screen: a message region stays in the accessibility tree', () => {
    const screen = sheet().replace(/@media print\s*\{[\s\S]*?\n\}/g, '');
    expect(screen).not.toMatch(/display:\s*none/);
    expect(screen).not.toMatch(/visibility:\s*hidden/);
  });

  it('narrows the gutter where the product wrap does', () => {
    const css = sheet();
    for (const kind of ['index', 'guides', 'post'])
      expect(
        rule(css, `.${kind} [data-v1-content] main`, '@media (max-width: 760px)'),
      ).toMatchObject({ 'padding-left': 'var(--v2-gutter-phone)' });
  });
});
