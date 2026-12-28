/** The original pages of a re-check in the render picks (issue #627), and renderCheck over them. */
import { describe, expect, it } from 'vitest';
import { fakeClient, memoryDailyBudget, type ReplyFixture } from './fakes.js';
import { preferOriginals, type OriginalSampledPage } from './originals.js';
import { renderCheck, type RenderCheckInput } from './run.js';
import type { RenderCandidate } from './sample.js';

const at = (path: string) => `https://repair.lab.crawlmouse.com${path}`;
const page = (
  path: string,
  template_key: string,
  over: Partial<RenderCandidate> = {},
): RenderCandidate => ({
  url: at(path),
  template_key,
  kind: 'content',
  status_code: 200,
  is_html: true,
  pagerank_share: 0.1,
  fetched_under_our_robots: true,
  ...over,
});
const pick = (
  path: string,
  template_key: string,
  picked_for: OriginalSampledPage['picked_for'],
): OriginalSampledPage => ({ url: at(path), template_key, picked_for });
const short = (picks: readonly OriginalSampledPage[]) =>
  picks.map((p) => `${p.url.replace(at(''), '')} ${p.picked_for}`);

const PICKS = [
  pick('/blog/top', '/blog/{slug}', 'open_fix'),
  pick('/shop/top', '/shop/{slug}', 'template'),
  pick('/', '/', 'template'),
  pick('/blog/next', '/blog/{slug}', 'pagerank'),
  pick('/shop/next', '/shop/{slug}', 'pagerank'),
];

describe('preferOriginals', () => {
  it('gives a template’s own place to its original, then the ranked places, in the order given', () => {
    const originals = ['/blog/b', '/blog/a', '/blog/c'].map((p) => page(p, '/blog/{slug}'));
    expect(short(preferOriginals(PICKS, originals, 5))).toEqual([
      '/blog/b original',
      '/shop/top template',
      '/ template',
      '/blog/a original',
      '/blog/c original',
    ]);
  });

  it('renders no more pages than the budget, and leaves every other template its place', () => {
    const originals = Array.from({ length: 40 }, (_, i) => page(`/blog/o-${i}`, '/blog/{slug}'));
    const got = short(preferOriginals(PICKS, originals, 5));
    expect(got).toHaveLength(5);
    expect(got).toContain('/shop/top template');
    expect(got).toContain('/ template');
  });

  it('leaves the picks as they were when each original is one of them already', () => {
    const originals = [page('/blog/top', '/blog/{slug}'), page('/', '/')];
    expect(preferOriginals(PICKS, originals, 5)).toEqual(PICKS);
  });

  it('asks for no page a render may not ask for', () => {
    const originals = [
      page('/blog/private', '/blog/{slug}', { fetched_under_our_robots: false }),
      page('/blog/gone', '/blog/{slug}', { status_code: 404 }),
    ];
    expect(preferOriginals(PICKS, originals, 5)).toEqual(PICKS);
  });

  it('reads a page’s Readable group where the picks were made by group', () => {
    const picks = [pick('/one', '/one', 'large_group'), pick('/two', '/two', 'group_round')];
    const groups = new Map([
      [at('/one'), '/{page}'],
      [at('/two'), '/{page}'],
      [at('/mine'), '/{page}'],
    ]);
    expect(short(preferOriginals(picks, [page('/mine', '/mine')], 2, groups))).toEqual([
      '/mine original',
      '/two group_round',
    ]);
  });
});

describe('renderCheck with originals', () => {
  const html = '<body><main><p>one two three four</p></main></body>';
  const pages = ['/blog/a', '/blog/b', '/blog/c', '/shop/a'].map((p) =>
    page(p, p.startsWith('/blog') ? '/blog/{slug}' : '/shop/{slug}'),
  );
  const reply = (url: string): ReplyFixture => ({
    provenance: 'test',
    url,
    static: { html, browser_ms: 1 },
    rendered: { html, browser_ms: 1 },
  });
  const input = (over: Partial<RenderCheckInput> = {}): RenderCheckInput => ({
    candidates: pages.filter((p) => p.url !== at('/blog/c')),
    openFixTemplates: [],
    maxRenders: 2,
    previousStates: new Map(),
    client: fakeClient(pages.map((p) => reply(p.url))),
    admit: async () => {},
    caps: { perCheckMs: 600_000, perDayMs: 3_600_000 },
    daily: memoryDailyBudget(),
    sleep: async () => {},
    ...over,
  });

  it('renders an original outside the candidates, within the same number of renders', async () => {
    const without = await renderCheck(input());
    expect(without.pages.map((p) => p.url)).not.toContain(at('/blog/c'));
    const out = await renderCheck(input({ originals: [page('/blog/c', '/blog/{slug}')] }));
    expect(out.pages.filter((p) => p.rendered)).toHaveLength(2);
    expect(out.pages.find((p) => p.url === at('/blog/c'))).toMatchObject({
      rendered: true,
      picked_for: 'original',
    });
    expect(out.pages.map((p) => p.url)).toContain(at('/shop/a'));
  });

  it('renders what it did when the list is empty', async () => {
    expect(await renderCheck(input({ originals: [] }))).toEqual(await renderCheck(input()));
  });
});
