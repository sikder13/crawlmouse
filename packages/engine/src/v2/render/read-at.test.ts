import { describe, expect, it } from 'vitest';
import type { PageResult } from '@crawlmouse/types/v2';
import { emptyRootPool, renderCandidates, type SampledPage } from '../build/plan.js';
import type { Assembled } from '../build/assemble.js';
import { fakeClient, memoryDailyBudget, type ReplyFixture } from './fakes.js';
import { renderCheck, type RenderCheckInput } from './run.js';
import { selectRenders, type RenderCandidate } from './sample.js';
import { selectEmptyRoots } from './empty-root.js';

/*
 * A render reads a page at the address the crawl read it at (the row's final_url, by the rule of
 * packets/served-at.ts readAt), never at the canonical spelling the row is keyed by. The canonical
 * spelling drops a trailing slash; a server that answers the slashed address and not the bare one
 * answers the bare one 404, and Browser Run hands back the 404 page's HTML as the page's content.
 * Measured on production, 8 Dec 2026: text-drop.lab, sentinel.lab and fixme.lab answer
 * `/guides/sharpening-a-chisel` 404 with "Page not found There is no page at this address." (ten
 * words), and every one of their 44 non-root rows read 10 / 10 words, share 1.
 */

// The words below are counted by hand, not by the counter under test.
// 23: Borrowed chisels come back dull more often than any other tool in the library so this guide
//     shows how to restore an edge
const PAGE_TEXT =
  'Borrowed chisels come back dull more often than any other tool in the library so this guide shows how to restore an edge';
// 7: Sharpen at twenty five degrees then hone
const SCRIPT_TEXT = 'Sharpen at twenty five degrees then hone';
// 10: Page not found / There is no page at this address
const NOT_FOUND = '<main><h1>Page not found</h1><p>There is no page at this address.</p></main>';

const html = (body: string) =>
  `<!doctype html><html><head><title>t</title></head><body>${body}</body></html>`;

const BARE = 'https://text-drop.lab.test/guides/sharpening-a-chisel';
const SLASHED = `${BARE}/`;

/** The site: the slashed address serves the guide (23 words without JS, 30 with); the bare one is a 404. */
const SITE: ReplyFixture[] = [
  {
    provenance: 'read-at.test.ts',
    url: SLASHED,
    static: { html: html(`<main><p>${PAGE_TEXT}</p></main>`), browser_ms: 900 },
    rendered: {
      html: html(`<main><p>${PAGE_TEXT}</p><p>${SCRIPT_TEXT}</p></main>`),
      browser_ms: 1_400,
    },
  },
  {
    provenance: 'read-at.test.ts',
    url: BARE,
    static: { html: html(NOT_FOUND), browser_ms: 300 },
    rendered: { html: html(NOT_FOUND), browser_ms: 300 },
  },
];

const candidate = (over: Partial<RenderCandidate> = {}): RenderCandidate => ({
  url: BARE,
  template_key: '/guides/{slug}',
  kind: 'content',
  status_code: 200,
  is_html: true,
  pagerank_share: 0.2,
  fetched_under_our_robots: true,
  ...over,
});

function input(candidates: RenderCandidate[], admitted: string[] = []): RenderCheckInput {
  return {
    candidates,
    openFixTemplates: [],
    maxRenders: 25,
    previousStates: new Map(),
    client: fakeClient(SITE),
    admit: async (url) => {
      admitted.push(url);
    },
    caps: { perCheckMs: 600_000, perDayMs: 3_600_000 },
    daily: memoryDailyBudget(),
    sleep: async () => {},
  };
}

describe('a render reads the page at the address the crawl read it at', () => {
  it('measures the slashed page, not the bare spelling’s 404, on both sides', async () => {
    const admitted: string[] = [];
    const run = input([candidate({ read_at: SLASHED })], admitted);
    const out = await renderCheck(run);
    const [page] = out.pages;
    expect(page).toMatchObject({
      url: BARE,
      rendered: true,
      without_js: { raw_words: 23, rendered_words: 30, text_share: 23 / 30 },
    });
    const client = run.client as ReturnType<typeof fakeClient>;
    expect(client.calls).toEqual([
      { url: SLASHED, side: 'static' },
      { url: SLASHED, side: 'rendered' },
    ]);
    expect(admitted).toEqual([SLASHED]);
  });

  it('is the vector where the two differ: read at the bare spelling, the same page reads 10 / 10', async () => {
    // What production recorded before the fix, so the test above can fail.
    const out = await renderCheck(input([candidate()]));
    expect(out.pages[0]).toMatchObject({
      rendered: true,
      without_js: { raw_words: 10, rendered_words: 10, text_share: 1 },
    });
  });
});

/** A crawl row for `url`, read at `final_url` (status 200 unless given). */
const row = (url: string, final_url: string | null, over: Partial<PageResult> = {}): PageResult =>
  ({
    url,
    final_url,
    template_key: '/p/{slug}',
    kind: 'content',
    status_code: 200,
    is_html: true,
    pagerank_share: 0.1,
    redirect: { hops: [] },
    ...over,
  }) as unknown as PageResult;

const assembled = (pages: PageResult[]) =>
  ({ pages, content: new Map() }) as unknown as Pick<Assembled, 'pages' | 'content'>;

const readAtOf = (page: PageResult) => {
  const a = assembled([page]);
  const sampled: SampledPage[] = [
    { url: page.url, template_key: page.template_key, stage: 1, picked_for: 'template' },
  ];
  const graded = renderCandidates(a, sampled, [], new Map()).candidates[0];
  const emptyRoot = emptyRootPool(a)[0];
  // Both pools say the same thing about a page.
  expect(graded?.read_at).toBe(emptyRoot?.read_at);
  return graded?.read_at ?? graded?.url;
};

const hop = (from: string, status: number, location: string) => ({ from, status, location });

describe('the address each render candidate is read at (§10: varied over what the rule reads)', () => {
  it.each([
    // The trailing slash, both ways: a server that serves the slashed address, and one that serves
    // the bare one (the row's URL is then already where the request ended).
    ['slash added', row('https://a.test/p', 'https://a.test/p/'), 'https://a.test/p/'],
    ['slash removed', row('https://a.test/p', 'https://a.test/p'), 'https://a.test/p'],
    ['http to https', row('http://a.test/p', 'https://a.test/p'), 'https://a.test/p'],
    ['www to the apex', row('https://www.a.test/p', 'https://a.test/p/'), 'https://a.test/p/'],
    ['the apex to www', row('https://a.test/p', 'https://www.a.test/p/'), 'https://www.a.test/p/'],
    [
      'a 301',
      row('https://a.test/old', 'https://a.test/new/', {
        redirect: { hops: [hop('https://a.test/old', 301, 'https://a.test/new/')] },
      } as Partial<PageResult>),
      'https://a.test/new/',
    ],
    [
      'a 308',
      row('https://a.test/p', 'https://a.test/p/', {
        redirect: { hops: [hop('https://a.test/p', 308, 'https://a.test/p/')] },
      } as Partial<PageResult>),
      'https://a.test/p/',
    ],
    [
      'a chain: http, then www, then the slash',
      row('http://a.test/p', 'https://www.a.test/p/', {
        redirect: {
          hops: [
            hop('http://a.test/p', 301, 'https://a.test/p'),
            hop('https://a.test/p', 301, 'https://www.a.test/p'),
            hop('https://www.a.test/p', 308, 'https://www.a.test/p/'),
          ],
        },
      } as Partial<PageResult>),
      'https://www.a.test/p/',
    ],
  ])('%s', (_, page, expected) => {
    expect(readAtOf(page)).toBe(expected);
  });

  it('stays at the row’s URL when nothing answered elsewhere', () => {
    expect(readAtOf(row('https://a.test/p', null))).toBe('https://a.test/p');
  });

  // The crawl's 200 came from an address a render does not request. Read at the row's URL instead,
  // the render would measure whatever answers there (the class of note 122: Browser Run's /content
  // reply carries no status, so a 404 page reads as the page). Such a page is not rendered at all.
  it.each([
    ['another host', row('https://a.test/p', 'https://elsewhere.test/p/')],
    ['https down to http', row('https://a.test/p', 'http://a.test/p/')],
    ['credentials in the address', row('https://a.test/p', 'https://x@a.test/p/')],
    ['another port', row('https://a.test/p', 'https://a.test:8443/p/')],
  ])('is not rendered when the address that answered is %s', async (_, page) => {
    const a = assembled([page]);
    const sampled: SampledPage[] = [
      { url: page.url, template_key: page.template_key, stage: 1, picked_for: 'template' },
    ];
    const graded = renderCandidates(a, sampled, [], new Map()).candidates;
    const emptyRoot = emptyRootPool(a);
    expect(graded[0]?.read_at).toBeNull();
    expect(emptyRoot[0]?.read_at).toBeNull();
    expect(selectRenders(graded, [], 25)).toEqual([]);
    expect(
      selectEmptyRoots([{ ...emptyRoot[0]!, kind: 'thin', client_rendered: true }], 25),
    ).toEqual([]);
    // The same row answered at its own host is rendered: the check above can fail.
    const own = row(page.url, `${page.url}/`);
    const ownCandidates = renderCandidates(assembled([own]), sampled, [], new Map()).candidates;
    expect(selectRenders(ownCandidates, [], 25)).toHaveLength(1);
  });
});
