/**
 * CC-36 D3: each kept v1 public page's target in app/(v2-kept). For each page, against v1's own
 * module:
 * - with V2_CHECKS_PUBLIC off the target is a 404;
 * - it exports what v1's page exports, by name, and each export is v1's: the metadata (deep-equal,
 *   or for a page that reads params, the same answer for a representative param), the static
 *   params, and each route-segment literal;
 * - with the flag on it draws v2's shell, and inside the shell v1's markup with v1's header and
 *   footer taken out: exactly, or for the blog, research, post, guides and author pages (issue
 *   #424, drawn natively on v2) v1's words, headings, links and JSON-LD, or for the checker,
 *   status, legal, bot and takedown pages (issue #425, drawn natively on v2) v1's words, headings,
 *   links, form fields, labels and JSON-LD. The expected markup is cut from v1's render with a DOM parser, not
 *   with the element walk a target uses (`withoutV1Chrome`), so the two are not the same code.
 *
 * Header and Footer are stood in for by elements this file can find. Data a page reads (the audit,
 * the verification, the report row) comes from stubs.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import type { PublicReportRow } from '@/lib/reports';
import { allPostSlugs } from '@/lib/blog/posts';
import { publishedAuthors } from '@/lib/blog/authors';

vi.mock('@/components/layout/Header', () => ({
  Header: () => <header data-v1-chrome="header">v1 header</header>,
}));
vi.mock('@/components/layout/Footer', () => ({
  Footer: () => <footer data-v1-chrome="footer">v1 footer</footer>,
}));

const AUDIT_ID = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
const VERIFY_ID = '1c2d3e4f-5061-4b7c-9d8e-0f1a2b3c4d5e';
const SLUG = 'aB3dE5fG7hJ9kL1mN3pQ5r';

const row = (data: unknown) => {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data, error: null }),
  };
  return chain;
};
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({ from: () => row({ id: AUDIT_ID, url: 'https://example.com/' }) }),
}));
// Signed in, except on `/login`, which sends a signed-in person on (D-38) and draws its form only
// for someone signed out.
const session = vi.hoisted(() => ({ user: { id: 'user-1' } as { id: string } | null }));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => ({
    auth: { getUser: async () => ({ data: { user: session.user } }) },
    from: () =>
      row({
        id: VERIFY_ID,
        domain: 'example.com',
        method: 'dns_txt',
        verification_token: 'token',
        verified_at: null,
      }),
  }),
}));
vi.mock('@/app/audit/[id]/_lib/access', () => ({ isReadableAudit: async () => false }));
vi.mock('@/lib/reports', () => ({
  getPublicReport: async (): Promise<PublicReportRow> => ({
    domain: 'example.com',
    grade: 'B',
    score: 81,
    cms_detected: 'wordpress',
    orphan_count: 3,
    avg_depth: 2.1,
    takedown_requested_at: null,
    created_at: '2026-10-01T00:00:00.000Z',
    claimed_at: null,
    listed: false,
    indexable: false,
    hidden_at: null,
    white_label: null,
    report_snapshot: null,
  }),
}));
// The client components a page draws read the App Router's context, which a static render has not
// mounted; notFound() and redirect() stay Next's.
vi.mock('next/navigation', async (actual) => ({
  ...(await actual<typeof import('next/navigation')>()),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/components/v2/screens/public-report/ReportViewBeacon', () => ({
  ReportViewBeacon: () => <i data-beacon="" />,
}));

type Module = Record<string, unknown> & {
  default: (props: never) => ReactNode | Promise<ReactNode>;
};
interface Kept {
  from: string;
  v1: () => Promise<Module>;
  target: () => Promise<Module>;
  params?: Record<string, string>;
  searchParams?: Record<string, string>;
  /** Markup the target draws before v1's page: the report's view beacon (CC-29), as before CC-36. */
  before?: string;
}

/** Each row of `V2_REWRITES` under `/v2-kept`, and the report's (its target is v2-report's). */
const PAGES: Kept[] = [
  {
    from: '/ai-readiness-checker',
    v1: () => import('@/app/ai-readiness-checker/page'),
    target: () => import('./v2-kept/ai-readiness-checker/page'),
  },
  {
    from: '/audit/:id',
    v1: () => import('@/app/audit/[id]/page'),
    target: () => import('./v2-kept/audit/[id]/page'),
    params: { id: AUDIT_ID },
    searchParams: { view: 'ai' },
  },
  {
    from: '/authors/:slug',
    v1: () => import('@/app/authors/[slug]/page'),
    target: () => import('./v2-kept/authors/[slug]/page'),
    params: { slug: 'udaay-sikder' },
  },
  {
    from: '/blog',
    v1: () => import('@/app/blog/page'),
    target: () => import('./v2-kept/blog/page'),
  },
  {
    from: '/blog/research',
    v1: () => import('@/app/blog/research/page'),
    target: () => import('./v2-kept/blog/research/page'),
  },
  {
    from: '/blog/:slug',
    v1: () => import('@/app/blog/[slug]/page'),
    target: () => import('./v2-kept/blog/[slug]/page'),
    params: { slug: 'orphan-pages' },
  },
  { from: '/bot', v1: () => import('@/app/bot/page'), target: () => import('./v2-kept/bot/page') },
  {
    from: '/guides',
    v1: () => import('@/app/guides/page'),
    target: () => import('./v2-kept/guides/page'),
  },
  // `/login`'s target is v2's Log in (lane e), not v1's page in the shell: v2-kept/login/page.test.tsx.
  {
    from: '/status',
    v1: () => import('@/app/status/page'),
    target: () => import('./v2-kept/status/page'),
  },
  {
    from: '/takedown',
    v1: () => import('@/app/takedown/page'),
    target: () => import('./v2-kept/takedown/page'),
  },
  {
    from: '/verify/:id',
    v1: () => import('@/app/verify/[id]/page'),
    target: () => import('./v2-kept/verify/[id]/page'),
    params: { id: VERIFY_ID },
    searchParams: { next: '/r/x' },
  },
  {
    from: '/privacy',
    v1: () => import('@/app/privacy/page'),
    target: () => import('./v2-kept/privacy/page'),
  },
  {
    from: '/terms',
    v1: () => import('@/app/terms/page'),
    target: () => import('./v2-kept/terms/page'),
  },
  { from: '/aup', v1: () => import('@/app/aup/page'), target: () => import('./v2-kept/aup/page') },
  {
    from: '/subprocessors',
    v1: () => import('@/app/subprocessors/page'),
    target: () => import('./v2-kept/subprocessors/page'),
  },
  {
    from: '/r/:slug',
    v1: () => import('@/app/r/[slug]/page'),
    target: () => import('@/app/v2-report/[slug]/page'),
    params: { slug: SLUG },
    before: '<i data-beacon=""></i>',
  },
];

const propsOf = (p: Kept) =>
  ({
    params: Promise.resolve(p.params ?? {}),
    searchParams: Promise.resolve(p.searchParams ?? {}),
  }) as never;

/** Next's notFound() throws an error whose digest names the 404 fallback. */
async function digestOf(render: () => unknown): Promise<string> {
  try {
    await render();
  } catch (error) {
    return String((error as { digest?: unknown }).digest);
  }
  return 'rendered';
}

const SEGMENT_CONFIG = [
  'dynamic',
  'dynamicParams',
  'revalidate',
  'fetchCache',
  'runtime',
  'preferredRegion',
  'maxDuration',
];

/** v1's markup with its header and footer cut out by a DOM parser, and a wrapper they leave empty. */
function withoutChromeByDom(markup: string): string {
  const doc = new JSDOM(`<body><div id="root">${markup}</div></body>`).window.document;
  const root = doc.getElementById('root')!;
  for (const el of [...root.querySelectorAll('[data-v1-chrome]')]) {
    const parent = el.parentElement!;
    const alone = parent !== root && parent.childNodes.length === 1;
    (alone ? parent : el).remove();
  }
  return root.innerHTML;
}

/** Markup parsed as the children of one element (a leading script stays in the body). */
const fragment = (markup: string): HTMLElement => {
  const doc = new JSDOM(`<body><div id="root">${markup}</div></body>`).window.document;
  return doc.getElementById('root')!;
};

/** The ai-readiness form's container: the parent of the one form. */
const formBox = (root: ParentNode) => root.querySelector('form')!.parentElement!;

async function render(mod: Module, p: Kept): Promise<string> {
  return renderToStaticMarkup(<>{await mod.default(propsOf(p))}</>);
}

/**
 * Issue #424: the blog, research, post, guides and author pages, drawn natively on v2
 * (`components/v2/screens/blog`) rather than as v1's markup. For these the contract is content
 * parity with v1's own page: the same visible words, headings in order, links (href and text) and
 * JSON-LD, with one allowed difference, the decorative arrow after "Read more" in a post row. None
 * carries v1's content wrapper or the v2 tone any more (F-265's tone was for v1's markup).
 */
const BLOG = new Set(['/blog', '/blog/:slug', '/blog/research', '/guides', '/authors/:slug']);

/**
 * Issue #425: the checker, status, legal, bot and takedown pages, drawn natively on v2
 * (`components/v2/screens/{ai-readiness,status,legal}`) rather than as v1's markup. For these the
 * contract is content parity with v1's own page: the same visible words in `main`, the headings in
 * order, the links (href and text), the form fields and their labels, and the JSON-LD, with nothing
 * added but the long-form contents rail and its disclosure. Two parts are compared apart: the
 * checker's form, which is v2's (v1's posts to a route the cutover retires, Q4), and the
 * subprocessors list, one v2 table where v1 drew a table and, for phones, the same rows as cards.
 */
const NATIVE = new Set([
  '/ai-readiness-checker',
  '/status',
  '/privacy',
  '/terms',
  '/aup',
  '/subprocessors',
  '/bot',
  '/takedown',
]);

const words = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** The target's page with what the template adds taken out: the rail and its disclosure. */
function withoutAdditions(root: HTMLElement): HTMLElement {
  for (const el of [...root.querySelectorAll('[data-v2-contents]')]) el.remove();
  return root;
}

const headings = (root: ParentNode) =>
  [...root.querySelectorAll('h1, h2, h3')].map((h) => `${h.tagName} ${words(h)}`);

const links = (root: ParentNode) =>
  [...root.querySelectorAll('a[href]')].map((a) => `${a.getAttribute('href')} ${words(a)}`);

/**
 * The one change to the words a blog page may make (issue #424, item 4): the decorative arrow after
 * "Read more" in a post row is dropped. Applied to v1's side only, so the v2 side must match it.
 */
const withoutReadMoreArrow = (text: string) => text.replace(/Read more →/g, 'Read more');

/** Each JSON-LD block in a page, in order, as parsed data. */
const jsonLdOf = (root: ParentNode) =>
  [...root.querySelectorAll('script[type="application/ld+json"]')].map((s) =>
    JSON.parse(s.textContent ?? 'null'),
  );

/** The v1 class names the issue lists (acceptance criterion 1), none of which a blog page may carry. */
const V1_MARKERS =
  /\b(?:bg-cream|font-display|text-ink|border-oat|text-peach|bg-oat|rounded-card|bg-white|font-bold|hover:text-peach)\b/;

/**
 * Content parity between v1's page (chrome cut out) and the v2 target: the words of `main`, the
 * headings in order, the links, and the JSON-LD, the arrow after "Read more" aside. The target holds
 * no v1 class and none of v1's wrapper.
 */
function expectBlogParity(want: HTMLElement, page: HTMLElement, markup: string) {
  const got = page.querySelector('[data-v2-shell] > [data-v2-blog-content]');
  expect(got, 'the v2 blog content sits directly in the shell').not.toBeNull();
  expect(page.querySelectorAll('[data-v1-content], [data-v1-tone]')).toHaveLength(0);
  expect(markup).not.toMatch(V1_MARKERS);
  const [mine, theirs] = [got!.querySelectorAll('main'), want.querySelectorAll('main')];
  expect(mine).toHaveLength(1);
  expect(theirs).toHaveLength(1);
  expect(words(mine[0]!)).toBe(withoutReadMoreArrow(words(theirs[0]!)));
  expect(words(mine[0]!).length).toBeGreaterThan(150);
  expect(headings(got!)).toEqual(headings(want));
  expect(links(got!)).toEqual(links(want).map(withoutReadMoreArrow));
  expect(jsonLdOf(page)).toEqual(jsonLdOf(want));
}

/** Each form field, as what a reader and the request see of it: its kind, type and constraints. */
const fields = (root: ParentNode) =>
  [...root.querySelectorAll('input, textarea, select')].map((el) =>
    [
      el.tagName.toLowerCase(),
      el.getAttribute('type') ?? '',
      el.hasAttribute('required') ? 'required' : '',
      el.getAttribute('placeholder') ?? '',
      el.getAttribute('minlength') ?? '',
      el.getAttribute('rows') ?? '',
    ].join('|'),
  );

const labels = (root: ParentNode) => [...root.querySelectorAll('label')].map(words);

/**
 * Content parity between v1's page (chrome cut out) and the native v2 target (issue #425). The
 * target holds none of the listed v1 classes and none of v1's wrapper.
 */
function expectNativeParity(p: Kept, want: HTMLElement, page: HTMLElement, markup: string) {
  const got = page.querySelector<HTMLElement>('[data-v2-shell] > [data-v2-native]');
  expect(got, 'the native v2 content sits directly in the shell').not.toBeNull();
  expect(page.querySelectorAll('[data-v1-content], [data-v1-tone]')).toHaveLength(0);
  expect(markup).not.toMatch(V1_MARKERS);
  const mine = withoutAdditions(got!);
  if (p.from === '/subprocessors') {
    // v1's phone cards repeat the table's rows; the v2 page draws the one table at every width.
    const cards = [...want.querySelectorAll('[class~="md:hidden"]')];
    expect(cards).toHaveLength(1);
    for (const el of cards) el.remove();
    expect(mine.querySelectorAll('table')).toHaveLength(1);
  }
  if (p.from === '/ai-readiness-checker') {
    expect(formBox(want).querySelector('form')).not.toBeNull();
    const form = formBox(mine).querySelector('form[aria-label="Start an audit"]');
    expect(form?.querySelector('input[name="url"]')).not.toBeNull();
    expect(form?.querySelector('label')).not.toBeNull();
    formBox(want).innerHTML = '';
    formBox(mine).innerHTML = '';
  }
  const [ours, theirs] = [mine.querySelectorAll('main'), want.querySelectorAll('main')];
  expect(ours).toHaveLength(1);
  expect(theirs).toHaveLength(1);
  expect(words(ours[0]!)).toBe(words(theirs[0]!));
  expect(words(ours[0]!).length).toBeGreaterThan(150);
  expect(headings(mine)).toEqual(headings(want));
  expect(links(mine)).toEqual(links(want));
  expect(fields(mine)).toEqual(fields(want));
  expect(labels(mine)).toEqual(labels(want));
  expect(jsonLdOf(page)).toEqual(jsonLdOf(want));
}

beforeEach(() => vi.stubEnv('V2_CHECKS_PUBLIC', '1'));
afterEach(() => vi.unstubAllEnvs());

describe.each(PAGES)('the kept page $from', (p) => {
  beforeEach(() => {
    session.user = p.from === '/login' ? null : { id: 'user-1' };
  });

  it('is a 404 with V2_CHECKS_PUBLIC off', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    const target = await p.target();
    expect(await digestOf(() => target.default(propsOf(p)))).toContain('404');
  }, 60_000);

  it('exports what v1’s page exports, each the same: metadata, static params, segment literals', async () => {
    const [v1, target] = [await p.v1(), await p.target()];
    // S-13: the shared report is rendered per request, so it also exports `dynamic`.
    const keys = (m: object) =>
      Object.keys(m)
        .filter((k) => !(p.from === '/r/:slug' && k === 'dynamic'))
        .sort();
    expect(keys(target)).toEqual(keys(v1));
    if (p.from === '/r/:slug')
      expect((target as { dynamic?: string }).dynamic).toBe('force-dynamic');
    if ('metadata' in v1) expect(target.metadata).toEqual(v1.metadata);
    if ('generateStaticParams' in v1)
      expect(target.generateStaticParams).toBe(v1.generateStaticParams);
    for (const key of SEGMENT_CONFIG) {
      if (p.from === '/r/:slug' && (key === 'dynamic' || key === 'revalidate')) continue;
      expect(target[key], key).toBe(v1[key]);
    }
    if (p.from === '/r/:slug') expect((target as { revalidate?: number }).revalidate).toBe(0);
    if ('generateMetadata' in v1) {
      type Gen = (props: never) => Promise<Metadata>;
      const want = await (v1.generateMetadata as Gen)(propsOf(p));
      const got = await (target.generateMetadata as Gen)(propsOf(p));
      if (p.from === '/blog/:slug') {
        // The post's share image, which v1's segment file supplies, is named by the target.
        const image = {
          url: `/blog/${p.params!.slug}/opengraph-image`,
          ...(await import('@/app/blog/[slug]/opengraph-image').then((m) => ({
            alt: m.alt,
            type: m.contentType,
            width: m.size.width,
            height: m.size.height,
          }))),
        };
        expect(got).toEqual({
          ...want,
          openGraph: { ...want.openGraph, images: [image] },
          twitter: { ...want.twitter, images: [image] },
        });
      } else expect(got).toEqual(want);
    }
  }, 60_000);

  it(`draws v2’s shell around ${BLOG.has(p.from) || NATIVE.has(p.from) ? 'v1’s content, natively' : 'v1’s own markup'}, v1’s header and footer taken out`, async () => {
    const [v1, target] = [await p.v1(), await p.target()];
    const want = fragment(withoutChromeByDom(await render(v1, p)));
    const markup = await render(target, p);
    const page = fragment(markup);
    expect(page.querySelectorAll('[data-v1-chrome]')).toHaveLength(0);
    expect(
      page.querySelectorAll('[data-v2-shell] > header nav[aria-label="Primary"]'),
    ).toHaveLength(1);
    expect(page.querySelectorAll('[data-v2-shell] > footer')).toHaveLength(1);
    if (BLOG.has(p.from)) {
      expectBlogParity(want, page, markup);
      return;
    }
    if (NATIVE.has(p.from)) {
      expectNativeParity(p, want, page, markup);
      return;
    }
    const got = page.querySelector('[data-v2-shell] > [data-v1-content]')!;
    expect(got.innerHTML).toBe(`${p.before ?? ''}${want.innerHTML}`);
    expect(got.innerHTML.length).toBeGreaterThan(200);
  }, 60_000);

  it('does not carry the v2 tone', async () => {
    const page = fragment(await render(await p.target(), p));
    expect(page.querySelectorAll('[data-v1-tone]')).toHaveLength(0);
    // A page drawn natively on v2 (the blog pages, issue #424; the checker, status, legal, bot and
    // takedown pages, issue #425) has no v1 wrapper at all.
    const contents = page.querySelectorAll('[data-v1-content]');
    expect(contents).toHaveLength(BLOG.has(p.from) || NATIVE.has(p.from) ? 0 : 1);
    for (const content of contents) expect(content.className).not.toMatch(/tone/);
  }, 60_000);
});

/**
 * Issue #424, acceptance criteria 1 and 4 over every post and every author, not one of each: each
 * target's content equals v1's page's, and its markup holds none of the listed v1 classes.
 */
describe('every blog post and every author page, against v1', () => {
  const sweep: Kept[] = [
    ...allPostSlugs().map((slug) => ({
      from: `/blog/${slug}`,
      v1: () => import('@/app/blog/[slug]/page'),
      target: () => import('./v2-kept/blog/[slug]/page'),
      params: { slug },
    })),
    ...publishedAuthors().map((a) => ({
      from: `/authors/${a.slug}`,
      v1: () => import('@/app/authors/[slug]/page'),
      target: () => import('./v2-kept/authors/[slug]/page'),
      params: { slug: a.slug },
    })),
  ];

  it('covers each post and each published author', () => {
    expect(sweep.filter((p) => p.from.startsWith('/blog/')).length).toBeGreaterThan(15);
    expect(sweep.filter((p) => p.from.startsWith('/authors/')).length).toBeGreaterThan(0);
  });

  it.each(sweep)(
    '$from: same words, headings, links and JSON-LD as v1, and no v1 class',
    async (p) => {
      const want = fragment(withoutChromeByDom(await render(await p.v1(), p)));
      const markup = await render(await p.target(), p);
      expectBlogParity(want, fragment(markup), markup);
    },
    60_000,
  );

  it('the arrow rule is live: a v1 post row carries the arrow, and the target does not', async () => {
    const p = PAGES.find((x) => x.from === '/blog')!;
    const v1 = await render(await p.v1(), p);
    const target = await render(await p.target(), p);
    expect(v1).toContain('Read more →');
    expect(target).not.toContain('→');
    expect(target).toContain('Read more');
  }, 60_000);
});
