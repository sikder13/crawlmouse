/**
 * Issue #424: the blog, research, post, guides and author screens, drawn natively on v2. Each
 * screen renders, in heading order, with its links and its list or table semantics; the post body
 * walk (`proseOf`) keeps every word, link, id and data attribute and gives no element a v1 class.
 * Parity with v1's own pages, page by page, is `app/(v2-kept)/kept-pages.test.tsx`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Link from 'next/link';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  authorPage,
  blogIndexPage,
  guidesPage,
  postPage,
  researchPage,
} from '@/app/(v2-kept)/_lib/BlogPages';
import { getAuthor } from '@/lib/blog/authors';
import { CLUSTERS } from '@/lib/blog/clusters';
import { allPostSlugs, postsByAuthor, postsNewestFirst, postsWithTag } from '@/lib/blog/posts';
import { getPost } from '@/lib/blog/registry';
import { JsonLd } from '@/lib/seo/jsonld';
import { AuthorScreen } from './AuthorScreen';
import { BlogIndexScreen } from './BlogIndexScreen';
import { PostList } from './PostList';
import { proseOf } from './prose';

vi.mock('next/navigation', async (actual) => ({
  ...(await actual<typeof import('next/navigation')>()),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

beforeEach(() => vi.stubEnv('V2_CHECKS_PUBLIC', '1'));
afterEach(() => vi.unstubAllEnvs());

const docOf = (node: ReactNode): Document =>
  new JSDOM(`<body>${renderToStaticMarkup(<>{node}</>)}</body>`).window.document;

const words = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const headings = (root: ParentNode) =>
  [...root.querySelectorAll('h1, h2, h3, h4')].map((h) => h.tagName);

/** The content the frame draws, under v2's shell. */
function contentOf(doc: Document): Element {
  const content = doc.querySelector('[data-v2-shell] > [data-v2-blog-content]');
  expect(content).not.toBeNull();
  return content!;
}

/**
 * A class this test build gives a CSS module's class (`_row_1a2b3c`). Every class on a blog page is
 * one of these, or `post-source`, the footnote marker a post body draws itself (`lib/blog/post-source`).
 */
const MODULE_CLASS = /^_[A-Za-z0-9]+_[0-9a-z]+$/;
const BODY_OWN = new Set(['post-source']);

function foreignClasses(root: Element): string[] {
  return [
    ...new Set(
      [...root.querySelectorAll('[class]')]
        .flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean))
        .filter((c) => !MODULE_CLASS.test(c) && !BODY_OWN.has(c)),
    ),
  ];
}

/** No level skipped on the way down, and one h1, first. */
function expectHeadingOrder(root: ParentNode) {
  const levels = headings(root).map((t) => Number(t.slice(1)));
  expect(levels[0]).toBe(1);
  expect(levels.filter((l) => l === 1)).toHaveLength(1);
  levels.forEach((l, i) => {
    if (i > 0) expect(l - levels[i - 1]!).toBeLessThanOrEqual(1);
  });
}

describe('PostList', () => {
  const posts = postsNewestFirst().slice(0, 3);

  it('is a list of rows, one per post, in the order given', () => {
    const doc = docOf(<PostList posts={posts} />);
    const list = doc.querySelectorAll('ul[data-v2-posts]');
    expect(list).toHaveLength(1);
    const rows = [...list[0]!.querySelectorAll(':scope > li')];
    expect(rows).toHaveLength(3);
    expect(rows.map((li) => li.querySelector(':scope > a')!.getAttribute('href'))).toEqual(
      posts.map((p) => `/blog/${p.slug}`),
    );
  });

  it('draws each row as one link: title (h2), date and reading time, excerpt, "Read more", no arrow', () => {
    const doc = docOf(<PostList posts={posts} />);
    for (const [i, li] of [...doc.querySelectorAll('li')].entries()) {
      const link = li.querySelector(':scope > a')!;
      expect([...link.children].map((c) => c.tagName)).toEqual(['H2', 'DIV', 'P', 'SPAN']);
      expect(words(link.querySelector('h2'))).toBe(posts[i]!.title);
      expect(link.querySelector('time')!.getAttribute('datetime')).toBe(posts[i]!.publishedAt);
      expect(words(link.querySelector('div'))).toContain(`${posts[i]!.readingMinutes} min read`);
      expect(words(link.querySelector('span'))).toBe('Read more');
    }
    expect(doc.body.textContent).not.toMatch(/[→↗»]/);
  });

  it('puts a post’s topics outside its link, and leaves out the one it is told to hide', () => {
    const research = postsWithTag('research');
    expect(research.length).toBeGreaterThan(0);
    const shown = docOf(<PostList posts={research} />);
    for (const li of shown.querySelectorAll('li')) {
      const topics = li.querySelectorAll(':scope > p a');
      expect(topics.length).toBeGreaterThan(0);
      for (const a of topics) expect(a.closest('li > a')).toBeNull();
    }
    const hidden = docOf(<PostList posts={research} hideTag="research" />);
    expect(
      [...hidden.querySelectorAll('li > p a')].map((a) => a.getAttribute('href')),
    ).not.toContain('/blog/research');
  });
});

describe('PostList, featured', () => {
  const posts = postsNewestFirst().slice(0, 3);

  it('marks the list as led by its first post only when asked, and keeps the same rows', () => {
    const plain = docOf(<PostList posts={posts} />);
    expect(plain.querySelector('ul[data-v2-featured]')).toBeNull();
    const led = docOf(<PostList posts={posts} featured />);
    const list = led.querySelector('ul[data-v2-posts][data-v2-featured]')!;
    expect(list.getAttribute('class')).toMatch(/_featured_/);
    expect(
      [...list.querySelectorAll(':scope > li > a')].map((a) => a.getAttribute('href')),
    ).toEqual(posts.map((p) => `/blog/${p.slug}`));
  });

  it('marks the first post, and no other, as the featured post', () => {
    const plain = docOf(<PostList posts={posts} />);
    expect(plain.querySelectorAll('[data-v2-featured-post]')).toHaveLength(0);
    const marked = docOf(<PostList posts={posts} featured />).querySelectorAll(
      '[data-v2-featured-post]',
    );
    expect(marked).toHaveLength(1);
    expect(marked[0]!.querySelector(':scope > a')!.getAttribute('href')).toBe(
      `/blog/${posts[0]!.slug}`,
    );
  });

  it('draws each post as a card whose link covers it, with its topics outside that link', () => {
    const doc = docOf(<PostList posts={posts} featured />);
    for (const li of doc.querySelectorAll('li')) {
      expect(li.getAttribute('class')).toMatch(/_linkCard_/);
      expect(li.querySelector(':scope > a')!.getAttribute('class')).toMatch(/_cover_/);
    }
  });
});

describe('BlogIndexScreen', () => {
  it('draws the title as the one h1, its line, then one h2 per post', () => {
    const posts = postsNewestFirst();
    const doc = docOf(<BlogIndexScreen kind="index" title="T" lead="L" posts={posts} />);
    const content = contentOf(doc);
    expect(headings(content)).toEqual(['H1', ...posts.map(() => 'H2')]);
    expectHeadingOrder(content);
    expect(content.querySelector('nav[aria-label="Breadcrumb"]')).toBeNull();
    expect(doc.querySelector('[data-v2-blog="index"]')).not.toBeNull();
  });

  it('draws the breadcrumb, Home then Blog, when asked', () => {
    const doc = docOf(<BlogIndexScreen kind="research" breadcrumb title="T" lead="L" posts={[]} />);
    const crumbs = contentOf(doc).querySelector('nav[aria-label="Breadcrumb"]')!;
    expect([...crumbs.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      '/',
      '/blog',
    ]);
  });

  it('draws the structured data it is given, before the page', () => {
    const doc = docOf(
      <BlogIndexScreen
        kind="index"
        title="T"
        lead="L"
        posts={[]}
        ld={<JsonLd data={{ a: 1 }} />}
      />,
    );
    const content = contentOf(doc);
    expect(content.firstElementChild!.matches('script[type="application/ld+json"]')).toBe(true);
  });
});

describe('AuthorScreen', () => {
  const author = getAuthor('udaay-sikder')!;
  const posts = postsByAuthor(author.slug);

  it('draws one object, the author (the h1, role and profile link), then the posts', () => {
    const doc = docOf(<AuthorScreen author={author} posts={posts} />);
    const content = contentOf(doc);
    const card = content.querySelectorAll('[data-v2-author]');
    expect(card).toHaveLength(1);
    expect(words(card[0]!.querySelector('h1'))).toBe(author.name);
    const profile = card[0]!.querySelector('a')!;
    expect(profile.getAttribute('href')).toBe(author.linkedin);
    expect(profile.getAttribute('rel')).toBe('me noopener');
    expect(content.querySelectorAll('ul[data-v2-posts] > li')).toHaveLength(posts.length);
    expectHeadingOrder(content);
  });
});

describe('the five pages, as the kept targets draw them', () => {
  const PAGES: [string, () => ReactNode][] = [
    ['/blog', blogIndexPage],
    ['/blog/research', researchPage],
    ['/guides', guidesPage],
    ['/authors/udaay-sikder', () => authorPage('udaay-sikder')],
    ['/blog/orphan-pages', () => postPage('orphan-pages')],
  ];

  it.each(PAGES)('%s: one main, one h1, headings in order, and no class but v2’s', (_p, draw) => {
    const doc = docOf(draw());
    const content = contentOf(doc);
    expect(content.querySelectorAll('main')).toHaveLength(1);
    expectHeadingOrder(content);
    expect(foreignClasses(content)).toEqual([]);
  });

  it('/guides: a section per topic at its id, its guides as a list of links, one orange action', () => {
    const doc = docOf(guidesPage());
    const content = contentOf(doc);
    const topics = CLUSTERS.filter((c) => c.slugs.length > 0);
    const sections = [...content.querySelectorAll('main > section')];
    expect(sections.map((s) => s.id)).toEqual(topics.map((c) => c.id));
    for (const [i, s] of sections.entries()) {
      expect(words(s.querySelector('h2'))).toBe(topics[i]!.title);
      expect([...s.querySelectorAll('ul > li > a')].map((a) => a.getAttribute('href'))).toEqual(
        topics[i]!.slugs.map((slug) => `/blog/${slug}`),
      );
    }
    const primary = doc.querySelectorAll('[data-v2-primary]');
    expect(primary).toHaveLength(1);
    expect(primary[0]!.getAttribute('href')).toBe('/');
    expect(words(primary[0]!)).toBe('Grade my site');
  });

  it('/blog marks its newest post, and only that one, as featured', () => {
    const blog = contentOf(docOf(blogIndexPage()));
    const marked = blog.querySelectorAll('[data-v2-featured-post]');
    expect(marked).toHaveLength(1);
    expect(marked[0]!.matches('ul[data-v2-featured] > li:first-child')).toBe(true);
    expect(words(marked[0]!.querySelector('h2'))).toBe(postsNewestFirst()[0]!.title);
  });

  it('/blog and /blog/research list their posts, newest first, without the arrow', () => {
    const blog = contentOf(docOf(blogIndexPage()));
    expect(
      [...blog.querySelectorAll('ul[data-v2-posts] > li > a')].map((a) => a.getAttribute('href')),
    ).toEqual(postsNewestFirst().map((p) => `/blog/${p.slug}`));
    const research = contentOf(docOf(researchPage()));
    expect(
      [...research.querySelectorAll('ul[data-v2-posts] > li > a')].map((a) =>
        a.getAttribute('href'),
      ),
    ).toEqual(postsWithTag('research').map((p) => `/blog/${p.slug}`));
    expect(blog.textContent).not.toContain('→');
  });
});

describe('a post', () => {
  it.each(allPostSlugs())(
    '/blog/%s: the article, one orange action, tables in scroll boxes',
    (slug) => {
      const doc = docOf(postPage(slug));
      const content = contentOf(doc);
      const main = content.querySelector('main')!;
      expect([...main.children].map((c) => c.tagName).slice(0, 3)).toEqual([
        'NAV',
        'ARTICLE',
        'ASIDE',
      ]);
      expectHeadingOrder(content);
      expect(foreignClasses(content)).toEqual([]);
      // The prompt's button is the page's one primary action; a link the body draws as a button is not.
      const primary = doc.querySelectorAll('[data-v2-primary]');
      expect(primary).toHaveLength(1);
      expect(primary[0]!.closest('aside')).not.toBeNull();
      // Each table keeps its semantics and sits in a box that scrolls.
      const prose = main.querySelector('[data-v2-prose]')!;
      for (const table of prose.querySelectorAll('table')) {
        expect(table.parentElement!.hasAttribute('data-v2-table')).toBe(true);
        expect(table.querySelectorAll('tr').length).toBeGreaterThan(1);
        const caption = table.querySelector('caption');
        if (caption) expect(table.firstElementChild).toBe(caption);
      }
      // A footnote mark opens a source the page has.
      for (const a of prose.querySelectorAll('sup a[href^="#"]')) {
        expect(prose.querySelector(a.getAttribute('href')!)).not.toBeNull();
      }
    },
  );

  it('keeps the post body’s tables, headings and links as many as v1’s body draws', () => {
    for (const slug of allPostSlugs()) {
      const { Body } = getPost(slug)!;
      const v1 = docOf(<Body />);
      const v2 = docOf(<>{proseOf((Body as () => ReactNode)())}</>);
      for (const sel of ['table', 'th', 'td', 'caption', 'h2', 'h3', 'a[href]', 'li', 'code']) {
        expect(v2.querySelectorAll(sel).length, `${slug} ${sel}`).toBe(
          v1.querySelectorAll(sel).length,
        );
      }
      expect(words(v2.body), slug).toBe(words(v1.body));
    }
  });
});

describe('proseOf', () => {
  /** A body in v1's shape, with each part `proseOf` treats by its place. */
  const body = (
    <>
      <div className="mb-8 rounded-2xl border p-6">
        <div className="text-xs font-semibold">Quick answer</div>
        <div className="mt-2">The answer.</div>
      </div>
      <p className="lead-in">
        See{' '}
        <Link href="/blog/x" className="any">
          x
        </Link>{' '}
        and <code className="c">y</code>.
      </p>
      <table className="w-full">
        <caption className="cap">A caption</caption>
        <tbody>
          <tr>
            <th className="th" scope="row">
              Row
            </th>
            <td className="td">Cell</td>
          </tr>
        </tbody>
      </table>
      <div className="overflow-x-auto">
        <table data-table="t2">
          <tbody>
            <tr>
              <td>Two</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className="my-10 rounded-2xl p-6">
        <div className="title">A box title</div>
        <p className="mt-1">Words.</p>
        <Link href="/" className="mt-4 inline-block rounded-full px-6">
          Grade my site
        </Link>
      </div>
      <p className="mt-10 text-sm">Sources.</p>
      <ol id="data">
        <li id="data-1">One</li>
      </ol>
      <JsonLd data={{ '@type': 'FAQPage' }} />
    </>
  );
  const doc = docOf(<div id="root">{proseOf(body)}</div>);
  const root = doc.getElementById('root')!;

  it('keeps every word, id, data attribute, link and the structured data', () => {
    const v1 = docOf(<div id="root">{body}</div>).getElementById('root')!;
    expect(words(root)).toBe(words(v1));
    expect(root.querySelector('table[data-table="t2"]')).not.toBeNull();
    expect(root.querySelector('ol#data > li#data-1')).not.toBeNull();
    expect(root.querySelector('th[scope="row"]')).not.toBeNull();
    expect([...root.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      '/blog/x',
      '/',
    ]);
    expect(
      JSON.parse(root.querySelector('script[type="application/ld+json"]')!.textContent!),
    ).toEqual({ '@type': 'FAQPage' });
  });

  it('drops every v1 class: what is left is this module’s', () => {
    expect(foreignClasses(root)).toEqual([]);
    expect(
      root.querySelectorAll('.lead-in, .c, .th, .td, .cap, .w-full, .overflow-x-auto'),
    ).toHaveLength(0);
    // The paragraph, the code and the cells carry no class at all: the article styles them by tag.
    for (const sel of ['code', 'th', 'td', 'caption', 'ol', 'li'])
      expect(root.querySelector(`${sel}[class]`), sel).toBeNull();
  });

  it('marks the quick answer and its label, a box’s title, and a link in a box as the neutral action', () => {
    const answer = root.querySelectorAll('[data-v2-answer]');
    expect(answer).toHaveLength(1);
    expect(answer[0]!.firstElementChild!.getAttribute('class')).toMatch(/answerLabel/);
    const boxes = [...root.children].filter((c) =>
      /(^|\s)_box_/.test(c.getAttribute('class') ?? ''),
    );
    expect(boxes).toHaveLength(2);
    expect(boxes[1]!.firstElementChild!.getAttribute('class')).toMatch(/boxTitle/);
    const action = boxes[1]!.querySelector('a')!;
    expect(action.getAttribute('class')).toMatch(/_action_/);
    expect(action.hasAttribute('data-v2-primary')).toBe(false);
    // A link in running text takes no class.
    expect(root.querySelector('p a')!.hasAttribute('class')).toBe(false);
  });

  it('puts a bare table in a scroll box, and makes a table’s own box the scroll box', () => {
    const tables = [...root.querySelectorAll('table')];
    expect(tables).toHaveLength(2);
    for (const t of tables) {
      expect(t.parentElement!.hasAttribute('data-v2-table')).toBe(true);
      expect(t.parentElement!.getAttribute('class')).toMatch(/tableWrap/);
    }
  });

  it('draws a small-print paragraph at the top as the note', () => {
    const note = [...root.querySelectorAll(':scope > p')].find((p) => words(p) === 'Sources.')!;
    expect(note.getAttribute('class')).toMatch(/_note_/);
  });
});

describe('Blog.module.css', () => {
  const css = readFileSync(join(__dirname, 'Blog.module.css'), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  );

  it('sets type in IBM Plex tokens only, at 400, 500 or 600', () => {
    for (const m of css.matchAll(/font-weight:\s*([^;]+);/g))
      expect(['400', '500', '600']).toContain(m[1]!.trim());
    for (const m of css.matchAll(/font-family:\s*([^;]+);/g))
      expect(m[1]!.trim()).toMatch(/^var\(--v2-font-(display|body|mono)\)$/);
  });

  it('holds no raw hex, gradient, glass, capitals, infinite motion or arrow', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/gradient\(|backdrop-filter|uppercase|infinite|[→↗»]/);
  });

  it('uses 8px surfaces and 4px pills from the tokens, and no box shadow (issue 535)', () => {
    for (const m of css.matchAll(/border-radius:\s*([^;]+);/g))
      expect(m[1]!.trim()).toMatch(/^var\(--v2-radius-(control|surface|pill)\)$/);
    expect(css).not.toMatch(/shadow/);
  });

  /** The body of the first rule whose selector list ends with `selector`. */
  const bodyOf = (selector: string) => {
    const at = css.indexOf(`${selector} {`);
    expect(at, selector).toBeGreaterThan(-1);
    return css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at));
  };

  it('gives a card its depth by a 1px hairline and a surface step', () => {
    for (const card of ['.linkCard', '.card']) {
      expect(bodyOf(card)).toMatch(/border:\s*1px solid var\(--v2-card-line\)/);
      expect(bodyOf(card)).toMatch(/background:\s*var\(--v2-s1\)/);
    }
    expect(bodyOf('.featured > .row:first-child')).toMatch(/background:\s*var\(--v2-s2\)/);
  });

  it('answers hover and focus on a card by its hairline and surface alone, so nothing moves', () => {
    for (const [card, step] of [
      ['.linkCard', 'var(--v2-s2)'],
      ['.featured > .row:first-child', 'var(--v2-s3)'],
    ] as const)
      for (const state of [':hover', ':focus-within']) {
        const declared = bodyOf(`${card}${state}`)
          .split(';')
          .map((d) => d.trim())
          .filter(Boolean);
        expect(declared, `${card}${state}`).toEqual([
          'border-color: var(--v2-fg)',
          `background: ${step}`,
        ]);
      }
  });

  it('scrolls a table inside its box', () => {
    expect(css).toMatch(/\.tableWrap\s*\{[^}]*overflow-x:\s*auto/);
  });

  /** Each rule's selectors and body, outside any at-rule but `@media (hover: hover)`. */
  const rules = (src: string) =>
    [...src.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({
      selectors: m[1]!
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
      body: m[2]!,
    }));
  const reduced = (() => {
    const at = css.indexOf('@media (prefers-reduced-motion: reduce)');
    expect(at).toBeGreaterThan(-1);
    return css.slice(at);
  })();
  const main = css.slice(0, css.indexOf('@media (prefers-reduced-motion: reduce)'));

  it('changes only by a short transition of border or colour, never on a loop', () => {
    expect(css).not.toMatch(/@keyframes|animation/);
    for (const r of rules(main)) {
      const t = /(?:^|;)\s*transition:\s*([^;]+);/.exec(r.body);
      if (!t) continue;
      for (const part of t[1]!.split(/,(?![^(]*\))/)) {
        const [prop, duration] = part.trim().split(/\s+/);
        expect(['border-color', 'background-color', 'color', 'text-decoration-color']).toContain(
          prop,
        );
        expect(duration).toBe('150ms');
      }
    }
  });

  it('moves nothing: no transform is set', () => {
    expect(css).not.toMatch(/(?:^|[;{\s])(?:transform|translate|scale|rotate):/);
  });

  it('under reduced motion, removes every transition it sets', () => {
    const noTransition = new Set(
      rules(reduced)
        .filter((r) => /transition:\s*none/.test(r.body))
        .flatMap((r) => r.selectors),
    );
    for (const r of rules(main))
      if (/(?:^|;)\s*transition:/.test(r.body))
        for (const sel of r.selectors)
          expect(noTransition.has(sel), `${sel}: transition`).toBe(true);
  });
});
