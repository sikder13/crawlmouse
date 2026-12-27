/**
 * The Readable-point switch through the builder (CTO note 058): the render pool (condition 1), what
 * the check records, and that a check at today's grade version is built exactly as before while one at
 * the Readable-point version changes Readable, the AI total and nothing else a check stores
 * (condition 4). The figures for the synthetic site are worked by hand below.
 */
import { describe, expect, it } from 'vitest';
import { crawlRow, oneBatchBuild } from '../../../fixtures/v2/build/rows.js';
import { recordedBuild } from '../../../fixtures/v2/build/recorded.js';
import {
  EMPTY_SHELL_REPLIES,
  emptyShellBuild,
} from '../../../fixtures/v2/build/empty-shell-site.js';
import { JS_NAV_REPLIES, jsNavBuild } from '../../../fixtures/v2/build/js-nav-site.js';
import { shellBuild } from '../../../fixtures/v2/build/shell-site.js';
import { isGraded } from '../grade/technical-seo.js';
import { GRADE_VERSION } from '../grade/weights.js';
import { siteEstimate } from '../render/estimate.js';
import { fakeClient, memoryDailyBudget, type ReplyFixture } from '../render/fakes.js';
import { selectGroupRenders } from '../render/group-sample.js';
import { renderCheck, type RenderOutcome, type RenderedPage } from '../render/run.js';
import { selectRenders } from '../render/sample.js';
import { assemble } from './assemble.js';
import { readBatches } from './batches.js';
import { buildCheck, serialiseBuilt } from './build.js';
import { renderCandidates, sample } from './plan.js';
import { READABLE_POINT_GRADE_VERSION } from './readable-point.js';
import type { BuildInput } from './types.js';

const at = (input: BuildInput, version: string): BuildInput => ({
  ...input,
  check: { ...input.check, grade_version: version },
});
const assembledOf = (input: BuildInput) =>
  assemble(input, readBatches(input.batches, input.check, input.lineage.worker_release));

/**
 * 11 graded pages: the home page, 8 top-level pages (each its own crawl template, one group `/{page}`
 * because / has 8 children) and 2 `/docs/{slug}` pages (18 % of the graded pages, under the
 * large-group floor's 20 %). Rendered: the home page at 0.9 and five top-level pages at 0.2, 0.4, 0.6,
 * 0.8 and 1.0.
 *
 * Today (by crawl template): known = 0.9 + 0.2 + 0.4 + 0.6 + 0.8 + 1.0 = 3.9 over 6 templates; 5 pages
 * in templates with no render (3 top-level, 2 docs) → the range 30 × 3.9/11 = 10.636… to
 * 30 × 8.9/11 = 24.272…. Readable point: /{page} takes median 0.6 for 8 pages, / takes 0.9; covered 9
 * of 11, 6 measured, /{page} (73 %) measured on 5; share = (0.9 + 4.8) / 9; Readable = 30 × 5.7 / 9 = 19.
 */
const H = 'https://group-site.test';
const TOP = ['/alpha', '/beta', '/gamma', '/delta', '/epsilon', '/zeta', '/eta', '/theta'];
const DOCS = ['a', 'b'].map((s) => `/docs/page-${s}`);
const SHARES: [string, number][] = [
  ['', 0.9],
  ['/alpha', 0.2],
  ['/beta', 0.4],
  ['/gamma', 0.6],
  ['/delta', 0.8],
  ['/epsilon', 1],
];
function groupSite(): BuildInput {
  const rows = ['', ...TOP, ...DOCS].map((p) =>
    crawlRow({ url: `${H}${p}`, outcome: 'fetched', status: 200 }),
  );
  const pages: RenderedPage[] = SHARES.map(([p, s]) => ({
    url: `${H}${p}`,
    template_key: p === '' ? '/' : p,
    picked_for: 'template',
    rendered: true,
    without_js: {
      raw_words: Math.round(100 * s),
      rendered_words: 100,
      text_share: s,
      state: 'readable',
    },
  }));
  const render: RenderOutcome = {
    pages,
    browser_ms: 0,
    estimate: siteEstimate([]),
    settle_failed: false,
  };
  return { ...oneBatchBuild(H, rows), render };
}

describe('condition 1: the render pool', () => {
  const input = recordedBuild();
  const a = assembledOf(input);
  const s = sample(a);
  const sampled = [...s.stage1, ...s.stage2];

  it('off: the candidates are the sampled pages, as today, with no groups', () => {
    const plan = renderCandidates(a, sampled, [], new Map());
    const inSample = new Set(sampled.map((p) => p.url));
    expect(plan.candidates.map((c) => c.url)).toEqual(
      a.pages.filter((p) => inSample.has(p.url)).map((p) => p.url),
    );
    expect('groups' in plan).toBe(false);
    expect(plan).toEqual(renderCandidates(a, sampled, [], new Map(), { readablePoint: false }));
  });

  it('on: the candidates are every graded page of the finished crawl, each with its group', () => {
    const plan = renderCandidates(a, sampled, [], new Map(), { readablePoint: true });
    const graded = a.pages.filter(isGraded).map((p) => p.url);
    expect(plan.candidates.map((c) => c.url)).toEqual(graded);
    expect([...plan.groups!.keys()].sort()).toEqual([...graded].sort());
    // The recorded crawl's sample holds fewer graded pages than the crawl does.
    const off = renderCandidates(a, sampled, [], new Map()).candidates.filter(isGraded);
    expect(off.length).toBeLessThan(graded.length);
  });

  it('on: renderCheck picks a large group’s two first, then one page per group, largest first, from the whole graded set', async () => {
    const input = groupSite();
    const ga = assembledOf(input);
    const gs = sample(ga);
    const run = async (readablePoint: boolean) => {
      const plan = renderCandidates(ga, [...gs.stage1, ...gs.stage2], [], new Map(), {
        readablePoint,
      });
      const outcome = await renderCheck({
        ...plan,
        maxRenders: 3,
        maxEmptyRootRenders: 0,
        client: fakeClient([]),
        admit: async () => {},
        caps: { perCheckMs: 600_000, perDayMs: 3_600_000 },
        daily: memoryDailyBudget(),
        sleep: async () => {},
      });
      return { plan, outcome };
    };
    const on = await run(true);
    expect(on.outcome.pages.map((p) => p.url)).toEqual(
      selectGroupRenders(on.plan.candidates, on.plan.groups!, [], 3).map((p) => p.url),
    );
    // /{page} holds 8 of 11 pages (a large group): two of its pages, then /docs/{slug} (2 pages).
    expect(on.outcome.pages.map((p) => p.url.slice(H.length))).toEqual([
      expect.stringMatching(/^\/[a-z]+$/),
      expect.stringMatching(/^\/[a-z]+$/),
      expect.stringMatching(/^\/docs\//),
    ]);
    expect(on.outcome.estimate.templates_total).toBe(3);
    const off = await run(false);
    expect(off.outcome.pages.map((p) => p.url)).toEqual(
      selectRenders(off.plan.candidates, [], 3).map((p) => p.url),
    );
  });
});

describe('the builder at the Readable-point grade version', () => {
  it('refuses a version it does not grade, naming each it does', () => {
    expect(() => buildCheck(at(recordedBuild(), '9.9.9'))).toThrow(
      'buildCheck: the check asks for grade 9.9.9; this engine grades 2.0.0 or 2.1.0 or 2.2.0 or 2.3.0 or 2.4.0',
    );
  });

  it('admits a render of any graded page on, and only the sample’s off', () => {
    const input = recordedBuild();
    const a = assembledOf(input);
    const s = sample(a);
    const inSample = new Set([...s.stage1, ...s.stage2].map((p) => p.url));
    const outside = a.pages.find((p) => isGraded(p) && !inSample.has(p.url))!;
    expect(outside).toBeDefined();
    const render = structuredClone(input.render)!;
    const page = structuredClone(render.pages.find((p) => p.rendered)!);
    render.pages.push({ ...page, url: outside.url, template_key: outside.template_key });
    expect(() => buildCheck({ ...input, render })).toThrow(
      `buildCheck: a render of ${outside.url}, which neither the sample nor the empty-root picks hold`,
    );
    expect(
      buildCheck(at({ ...input, render }, READABLE_POINT_GRADE_VERSION)).check.grade_version,
    ).toBe('2.1.0');
  });

  it('gives Readable as a point over the groups, and records what it was measured on', () => {
    const off = buildCheck(groupSite());
    const on = buildCheck(at(groupSite(), READABLE_POINT_GRADE_VERSION));
    expect(off.check.ai_readability!.components.readable).toMatchObject({
      score: null,
      range: { min: 10.64, max: 24.27 },
    });
    expect(on.check.ai_readability!.components.readable).toMatchObject({ score: 19, range: null });
    expect(on.check.without_js!.readable).toEqual({
      measured_pages: 6,
      graded_pages: 11,
      groups_measured: 2,
      groups_total: 3,
      covered_pages: 9,
      below_floor: { coverage: false, renders: false, large_group: false },
      large_groups: [],
    });
    expect(off.check.without_js!).not.toHaveProperty('readable');
  });

  it('gives the site share over the same groups as Readable on, and over templates off', () => {
    // Off: the six rendered templates' shares, each one page: 3.9 / 6 = 0.65.
    // On: (0.9 + 8 × 0.6) / 9 = 5.7 / 9, the share Readable is 30 times.
    const off = buildCheck(groupSite());
    const on = buildCheck(at(groupSite(), READABLE_POINT_GRADE_VERSION));
    expect(off.check.without_js!.site_text_share).toBeCloseTo(0.65, 12);
    expect(on.check.without_js!.site_text_share).toBeCloseTo(5.7 / 9, 12);
    expect(30 * on.check.without_js!.site_text_share).toBeCloseTo(
      on.check.ai_readability!.components.readable.score!,
      2,
    );
  });
});

/** Every path at which `b` differs from `a`, array indices written `[]`. */
function changedPaths(a: unknown, b: unknown, at = ''): string[] {
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  if (a !== null && b !== null && typeof a === 'object' && typeof b === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    const step = (k: string) => (Array.isArray(a) ? `${at}[]` : `${at}.${k}`);
    return [
      ...new Set(
        [...keys].flatMap((k) =>
          changedPaths(
            (a as Record<string, unknown>)[k],
            (b as Record<string, unknown>)[k],
            step(k),
          ),
        ),
      ),
    ];
  }
  return [at];
}

async function rendered(input: BuildInput, replies: ReplyFixture[], readablePoint: boolean) {
  const a = assembledOf(input);
  const s = sample(a);
  const plan = renderCandidates(a, [...s.stage1, ...s.stage2], input.fixes, new Map(), {
    readablePoint,
  });
  const render = await renderCheck({
    ...plan,
    client: fakeClient(replies),
    admit: async () => {},
    caps: { perCheckMs: 600_000, perDayMs: 3_600_000 },
    daily: memoryDailyBudget(),
    sleep: async () => {},
  });
  return at({ ...input, render }, readablePoint ? READABLE_POINT_GRADE_VERSION : GRADE_VERSION);
}

const json = (input: BuildInput) => JSON.parse(serialiseBuilt(buildCheck(input))) as unknown;

/** What only the Readable-point version adds or moves (the rest of the build is byte-identical). */
const RECORD = [
  '.check.grade_version',
  '.check.without_js.readable',
  '.grades.grade_version',
  '.grades.inputs.ai.readable[].text_share',
];
/**
 * Where Readable itself moves: its score or range, and, when it becomes a point on a grade withheld
 * for other reasons too, `readable_unmeasured` leaves the withheld reasons and the reasons each fix's
 * AI effect waits on.
 */
const READABLE_MOVED = [
  '.check.ai_readability.components.readable.score',
  '.check.ai_readability.components.readable.range',
  '.check.ai_readability.withheld_reasons[]',
  '.fixes[].effect.ai_readability_pending_on[]',
  '.grades.ai_readability.components.readable.score',
  '.grades.ai_readability.components.readable.range',
  '.grades.ai_readability.withheld_reasons[]',
];
/**
 * Where the render pick itself moves something: the pool is every graded page, so a site whose sample
 * held fewer pages than the cap renders more of them (the PageRank fill). Those pages carry
 * `without_js`, and the rendered-page detectors read them: on the JS-navigation site both product
 * pages are rendered on (one off), so its JS-only navigation fix is `confirmed` rather than `likely`,
 * with the effect of two pages. No grade but Readable moves.
 */
const RENDER_PICK_MOVED = [
  '.check.without_js.reached_render_cap.of',
  '.fixes[].confidence',
  '.fixes[].effect.technical_seo',
  '.grades.inputs.seo.pages[].without_js',
  '.page_results[].without_js',
  '.summaries[].rendered',
];

describe('condition 4: off is today, on moves Readable and the AI total only', () => {
  const cases: [string, () => Promise<[BuildInput, BuildInput]>, string[]][] = [
    [
      'the recorded built site (every template rendered: Readable already a point)',
      async () => [recordedBuild(), at(recordedBuild(), READABLE_POINT_GRADE_VERSION)],
      RECORD,
    ],
    [
      'a site whose top-level pages group (Readable a range today, a point on)',
      async () => [groupSite(), at(groupSite(), READABLE_POINT_GRADE_VERSION)],
      [
        ...RECORD,
        ...READABLE_MOVED,
        // The site share is taken over the same groups as Readable on; the grading summary logs it.
        '.check.without_js.site_text_share',
        '.summaries[].site_text_share',
      ].sort(),
    ],
    [
      'the empty-shell site, rendered under each pick',
      async () => [
        await rendered(emptyShellBuild(), EMPTY_SHELL_REPLIES, false),
        await rendered(emptyShellBuild(), EMPTY_SHELL_REPLIES, true),
      ],
      // Its two graded pages are rendered either way, each its own group: the inputs do not move.
      ['.check.grade_version', '.check.without_js.readable', '.grades.grade_version'],
    ],
    [
      'the JS-navigation site, rendered under each pick',
      async () => [
        await rendered(jsNavBuild(), JS_NAV_REPLIES, false),
        await rendered(jsNavBuild(), JS_NAV_REPLIES, true),
      ],
      [...RECORD, ...RENDER_PICK_MOVED],
    ],
    [
      'the shell site (nothing rendered)',
      async () => [
        shellBuild({ clientRendered: true, shell: 'SHELL_WITH_TEXT' }),
        at(
          shellBuild({ clientRendered: true, shell: 'SHELL_WITH_TEXT' }),
          READABLE_POINT_GRADE_VERSION,
        ),
      ],
      ['.check.grade_version', '.grades.grade_version'],
    ],
  ];

  it.each(cases)('%s', async (_name, inputs, moved) => {
    const [off, on] = await inputs();
    expect(off.check.grade_version).toBe(GRADE_VERSION);
    expect(changedPaths(json(off), json(on)).sort()).toEqual([...moved].sort());
    // The other grades and records, compared whole.
    const [a, b] = [buildCheck(off).check, buildCheck(on).check];
    for (const k of [
      'technical_seo',
      'crawlers',
      'signals',
      'content',
      'coverage',
      'structure',
    ] as const)
      expect(b[k], k).toEqual(a[k]);
    expect(b.ai_readability!.components.access).toEqual(a.ai_readability!.components.access);
    expect(b.ai_readability!.components.signals).toEqual(a.ai_readability!.components.signals);
    expect(b.ai_readability!.components.quotable).toEqual(a.ai_readability!.components.quotable);
  });

  it('off builds the recorded site byte for byte as the golden file holds it', async () => {
    const { readFileSync } = await import('node:fs');
    const golden = readFileSync(
      new URL('../../../fixtures/v2/build/expected.json', import.meta.url),
      'utf8',
    );
    expect(serialiseBuilt(buildCheck(recordedBuild()))).toBe(golden);
  });
});

describe('monitoring across the switch: the first check at 2.1.0 is a version boundary', () => {
  const EARLIER = 'b0000000-0000-4000-8000-0000000000c0';
  /** The recorded check at `version`, after the same site checked a day earlier at 2.0.0. */
  function pair(version: string) {
    const earlier = buildCheck(recordedBuild());
    const previous = {
      ...earlier.diff_inputs,
      check: {
        ...earlier.check,
        id: EARLIER,
        queued_at: '2026-11-04T02:29:58Z',
        started_at: '2026-11-04T02:30:00Z',
        finished_at: '2026-11-04T02:41:00Z',
        tested_at: '2026-11-04T02:40:00Z',
      },
    };
    const base = recordedBuild();
    const second = buildCheck({
      ...base,
      check: { ...base.check, previous_check_id: EARLIER, grade_version: version },
      previous,
    });
    return { second };
  }

  it('writes one baseline row naming both versions, and no grade, crawler or fix row', () => {
    const { second } = pair(READABLE_POINT_GRADE_VERSION);
    expect(second.changes).toHaveLength(1);
    expect(second.changes[0]).toMatchObject({
      kind: 'baseline',
      subject: 'grade',
      grade_deltas: [],
      summary:
        'New baseline: grading changed from 2.0.0 to 2.1.0; earlier results are not compared.',
    });
  });

  it('writes no baseline row between two checks at the same version', () => {
    const { second } = pair(GRADE_VERSION);
    expect(second.changes.filter((c) => c.kind === 'baseline')).toEqual([]);
  });
});
