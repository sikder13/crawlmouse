/**
 * Replacing failed renders (issue #595, B4): after both phases, while a Readable floor is unmet, the
 * next pages of the short group are rendered, at most REPLACEMENT_MAX_RENDERS over a check's runs.
 */
import { describe, expect, it } from 'vitest';
import type { EmptyRootCandidate } from './empty-root.js';
import { fakeClient, memoryDailyBudget, type ReplyFixture } from './fakes.js';
import { REPLACEMENT_MAX_RENDERS, selectReplacements } from './group-sample.js';
import {
  RESERVE_PER_RENDER_MS,
  renderCheck,
  type RenderCheckInput,
  type RenderOutcome,
} from './run.js';
import type { RenderCandidate } from './sample.js';

const HOST = 'https://site.example';
const PAGE = 2 * RESERVE_PER_RENDER_MS;
const html = '<html><body><main><p>one two three four</p></main></body></html>';

const page = (path: string, template_key: string, pr: number): RenderCandidate => ({
  url: `${HOST}${path}`,
  template_key,
  kind: 'content',
  status_code: 200,
  is_html: true,
  pagerank_share: pr,
  fetched_under_our_robots: true,
});
/** `n` pages of one template, the first with the highest PageRank. */
const section = (name: string, n: number): RenderCandidate[] =>
  Array.from({ length: n }, (_, i) => page(`/${name}/p${i}`, `/${name}/{slug}`, 0.5 - i / 1000));
const groupsOf = (pages: readonly RenderCandidate[]) =>
  new Map(pages.map((p) => [p.url, p.template_key]));
const paths = (xs: readonly { url: string }[]) => xs.map((p) => p.url.slice(HOST.length));
const replacements = (o: RenderOutcome) => o.pages.filter((p) => p.picked_for === 'replacement');

const reply = (url: string): ReplyFixture => ({
  provenance: 'test',
  url,
  static: { html, browser_ms: 1000 },
  rendered: { html, browser_ms: 1000 },
});

/** A check of `pages`, whose renders fail (`page_failed`) for each path `fails` names. */
function input(
  pages: readonly RenderCandidate[],
  fails: (path: string) => boolean,
  over: Partial<RenderCheckInput> = {},
): RenderCheckInput {
  return {
    candidates: pages,
    groups: groupsOf(pages),
    openFixTemplates: [],
    maxRenders: 2,
    maxReplacementRenders: REPLACEMENT_MAX_RENDERS,
    previousStates: new Map(),
    client: fakeClient(
      pages.map((p) => reply(p.url)),
      {
        before: (_n, url) =>
          fails(url.slice(HOST.length))
            ? { ok: false, reason: 'page_failed', retryAfterMs: null, browserMs: 100 }
            : undefined,
      },
    ),
    admit: async () => {},
    caps: { perCheckMs: 6_000_000, perDayMs: 36_000_000 },
    daily: memoryDailyBudget(),
    sleep: async () => {},
    inFlight: 1,
    ...over,
  };
}

describe('selectReplacements', () => {
  const big = section('big', 10);
  const small = section('small', 3);
  const all = [...big, ...small];
  const pick = (measured: string[], tried: string[] = [], room = 10) =>
    paths(
      selectReplacements(
        all,
        groupsOf(all),
        new Set(measured.map((p) => `${HOST}${p}`)),
        new Set(tried.map((p) => `${HOST}${p}`)),
        room,
      ),
    );

  it('gives a large group its floor’s pages by PageRank, past those already tried', () => {
    // Of 13 pages both groups hold 20 % or more, so each needs two measured pages.
    expect(pick(['/small/p0', '/small/p1'], ['/big/p0', '/big/p1'])).toEqual([
      '/big/p2',
      '/big/p3',
    ]);
  });

  it('covers a large group that got no pick at all: nothing of it was tried', () => {
    expect(pick(['/small/p0', '/small/p1'])).toEqual(['/big/p0', '/big/p1']);
  });

  it('picks nothing once no floor holds, and nothing past the room left', () => {
    expect(pick(['/big/p0', '/big/p1', '/small/p0', '/small/p1'])).toEqual([]);
    expect(pick([], [], 3)).toHaveLength(3);
    expect(pick([], [], 0)).toEqual([]);
  });

  it('for coverage and renders, takes the largest group with no measured page', () => {
    // 20 groups of 2 pages: none is large. Two groups are measured, so 4 of 40 pages are covered.
    const many = Array.from({ length: 20 }, (_, i) =>
      section(`s${String(i).padStart(2, '0')}`, 2),
    ).flat();
    const measured = new Set([many[0]!.url, many[2]!.url]);
    const picked = selectReplacements(many, groupsOf(many), measured, measured, 10);
    // half of 40 pages is 10 groups: eight more, one page each
    expect(picked).toHaveLength(8);
    expect(new Set(picked.map((p) => p.template_key)).size).toBe(8);
    expect(picked.every((p) => p.picked_for === 'replacement')).toBe(true);
  });

  it('never picks a page that may not be rendered', () => {
    const barred = big.map((p) => ({ ...p, fetched_under_our_robots: false }));
    const pages = [...barred, ...small];
    const measured = new Set(small.map((p) => p.url));
    // /big is short of its floor, and none of its pages may be rendered
    expect(selectReplacements(pages, groupsOf(pages), measured, measured, 10)).toEqual([]);
  });
});

describe('renderCheck, replacing failed renders', () => {
  const big = section('big', 20);

  it('renders the next pages of the group whose picks failed, and stops when the floors are met', async () => {
    const fails = (p: string) => p === '/big/p0' || p === '/big/p1';
    const out = await renderCheck(input(big, fails));
    const without = await renderCheck(input(big, fails, { maxReplacementRenders: 0 }));
    expect(out.pages.map((p) => [p.url.slice(HOST.length), p.picked_for, p.rendered])).toEqual([
      ['/big/p0', 'large_group', false],
      ['/big/p1', 'large_group', false],
      ['/big/p2', 'replacement', true],
      ['/big/p3', 'replacement', true],
    ]);
    expect(out.replacement_renders).toBe(2);
    // the replacements are graded pages: the estimate is drawn from them
    expect(out.estimate.measured_pages).toBe(2);
    // two more pages, each a second with JavaScript and a second without
    expect(out.browser_ms).toBe(without.browser_ms + 2 * 2000);
  });

  it('renders none when every pick was measured', async () => {
    const out = await renderCheck(input(big, () => false));
    expect(replacements(out)).toEqual([]);
    expect(out.replacement_renders).toBe(0);
  });

  it('covers a large group the open-fix picks left with no pick at all', async () => {
    // Two templates with an open fix take the check's renders; /plan is 60 % of the pages with no pick.
    const pages = [...section('plan', 30), ...section('x', 10), ...section('y', 10)];
    const out = await renderCheck(
      input(pages, () => false, {
        openFixTemplates: ['/x/{slug}', '/y/{slug}'],
        maxRenders: 4,
      }),
    );
    const picked = out.pages.filter((p) => p.picked_for !== 'replacement');
    expect(picked.map((p) => p.picked_for)).toEqual(Array(4).fill('open_fix'));
    expect(paths(replacements(out))).toEqual(['/plan/p0', '/plan/p1']);
  });

  it(`asks for at most ${REPLACEMENT_MAX_RENDERS} when every page fails, and no page twice`, async () => {
    const out = await renderCheck(input(big, () => true));
    expect(REPLACEMENT_MAX_RENDERS).toBe(10);
    expect(replacements(out)).toHaveLength(10);
    expect(out.replacement_renders).toBe(10);
    expect(new Set(out.pages.map((p) => p.url)).size).toBe(12);
    expect(replacements(out).every((p) => !p.rendered && p.reason === 'page_failed')).toBe(true);
  });

  it('makes none without groups or a most, and says nothing of them', async () => {
    for (const over of [{ groups: undefined }, { maxReplacementRenders: undefined }]) {
      const out = await renderCheck(input(big, () => true, over));
      expect(replacements(out)).toEqual([]);
      expect(out).not.toHaveProperty('replacement_renders');
    }
  });

  describe('a page that could not be asked for is not recorded and not counted', () => {
    const failFirst = (p: string) => p === '/big/p0' || p === '/big/p1';

    it('today’s budget refuses the round', async () => {
      let asked = 0;
      const out = await renderCheck(
        input(big, failFirst, {
          daily: { reserve: async () => ++asked === 1, settle: async () => {} },
        }),
      );
      expect(asked).toBe(2);
      expect(replacements(out)).toEqual([]);
      expect(out.replacement_renders).toBe(0);
    });

    it('the check’s cap has room for one more page', async () => {
      const spent = (await renderCheck(input(big, failFirst, { maxReplacementRenders: 0 })))
        .browser_ms;
      const out = await renderCheck(
        input(big, failFirst, { caps: { perCheckMs: spent + PAGE, perDayMs: 36_000_000 } }),
      );
      expect(paths(replacements(out))).toEqual(['/big/p2']);
      expect(out.replacement_renders).toBe(1);
    });

    it('today’s budget refused the graded phase: it is not asked again', async () => {
      let asked = 0;
      const out = await renderCheck(
        input(big, () => false, {
          daily: { reserve: async () => (++asked, false), settle: async () => {} },
        }),
      );
      expect(asked).toBe(1);
      expect(replacements(out)).toEqual([]);
    });
  });

  it('runs after the empty-root phase, whose pages are what they are without it', async () => {
    const roots: EmptyRootCandidate[] = ['/app/1', '/app/2'].map((p) => ({
      ...page(p, '/app/{n}', 0.01),
      kind: 'thin',
      client_rendered: true,
    }));
    const make = (maxReplacementRenders: number) => {
      const base = input(big, (p) => p === '/big/p0');
      const client = fakeClient(
        [...big, ...roots].map((p) => reply(p.url)),
        {
          before: (_n, url) =>
            url.endsWith('/big/p0')
              ? { ok: false, reason: 'page_failed', retryAfterMs: null, browserMs: 100 }
              : undefined,
        },
      );
      return {
        client,
        input: {
          ...base,
          client,
          emptyRootCandidates: roots,
          maxEmptyRootRenders: 5,
          maxReplacementRenders,
        },
      };
    };
    const off = await renderCheck(make(0).input);
    const on = make(10);
    const out = await renderCheck(on.input);
    const emptyRoots = (o: RenderOutcome) => o.pages.filter((p) => p.picked_for === 'empty_root');
    expect(emptyRoots(out)).toHaveLength(2);
    expect(emptyRoots(out)).toEqual(emptyRoots(off));
    expect(paths(replacements(out))).toEqual(['/big/p2']);
    const asked = on.client.calls.map((c) => c.url);
    expect(asked.indexOf(`${HOST}/big/p2`)).toBeGreaterThan(asked.lastIndexOf(`${HOST}/app/2`));
  });

  it('a throw in a round leaves its pages phase_threw and ends the rounds; the graded pages stand', async () => {
    const base = input(big, () => false);
    const client = fakeClient(
      big.map((p) => reply(p.url)),
      {
        before: (_n, url) =>
          url.endsWith('/big/p0')
            ? { ok: false, reason: 'page_failed', retryAfterMs: null, browserMs: 100 }
            : url.endsWith('/big/p1')
              ? undefined
              : { ok: false, reason: 'rate_limited', retryAfterMs: 1, browserMs: 0 },
      },
    );
    const out = await renderCheck({
      ...base,
      client,
      sleep: async () => {
        throw new Error('timer gone');
      },
    });
    expect(out.pages.map((p) => [p.url.slice(HOST.length), p.rendered || p.reason])).toEqual([
      ['/big/p0', 'page_failed'],
      ['/big/p1', true],
      ['/big/p2', 'phase_threw'],
    ]);
  });
});

describe('a continuation', () => {
  const big = section('big', 20);

  it('keeps the earlier runs’ replacements, does not ask for a failed one again, and counts them all', async () => {
    const failing = new Set(['/big/p0', '/big/p1', '/big/p2']);
    // the first run may replace two pages: p2 fails, p3 is measured
    const first = await renderCheck(
      input(big, (p) => failing.has(p), { maxReplacementRenders: 2 }),
    );
    expect(replacements(first).map((p) => [p.url.slice(HOST.length), p.rendered])).toEqual([
      ['/big/p2', false],
      ['/big/p3', true],
    ]);
    const second = input(big, (p) => failing.has(p), { earlier: first });
    const out = await renderCheck(second);
    const asked = (second.client as ReturnType<typeof fakeClient>).calls.map((c) => c.url);
    expect(asked).not.toContain(`${HOST}/big/p2`);
    expect(asked).not.toContain(`${HOST}/big/p3`);
    const rendered = out.pages.filter((p) => p.rendered);
    expect(paths(rendered).sort()).toEqual(['/big/p3', '/big/p4']);
    expect(out.pages.filter((p) => p.url.endsWith('/big/p2'))).toHaveLength(1);
    expect(out.replacement_renders).toBe(3);
  });

  it('asks for none once the runs have made the most', async () => {
    const first = await renderCheck(input(big, () => true));
    expect(first.replacement_renders).toBe(REPLACEMENT_MAX_RENDERS);
    const out = await renderCheck(input(big, () => true, { earlier: first }));
    expect(out.replacement_renders).toBe(REPLACEMENT_MAX_RENDERS);
    expect(replacements(out)).toHaveLength(REPLACEMENT_MAX_RENDERS);
  });
});
