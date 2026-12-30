/**
 * S-653 (#608 a): the overview's verdict and its "If you fix one thing today" card recommend the same
 * fix, the Fix now fix with the highest estimated effect, never one with no measurable effect; and
 * when no fix moves a grade, both say so and recommend none.
 */
import { describe, expect, it } from 'vitest';
import type { Check, Fix, FixtureDataset } from '@crawlmouse/types/v2';
import { findCheck, fixture } from '../fixtures';
import { CHECKS } from '../recordings';
import { points, resultView, type ResultView } from './result';

const NO_MAP = { nodes: [], positions: {} };
const NONE = 'No fix moves a grade.';
const EDGE = 'f0000000-0000-4000-8000-0000000000c9';

const CHECK_OF = {
  'bad-site': CHECKS.badFirstAudit,
  'challenged-site': CHECKS.challengedFirstAudit,
} as const;

type Name = keyof typeof CHECK_OF;

function view(name: Name, edit: (d: FixtureDataset, c: Check) => void = () => {}) {
  const d = structuredClone(fixture(name)) as FixtureDataset;
  edit(d, findCheck(d, CHECK_OF[name]));
  const v = resultView(d, CHECK_OF[name], {
    map: NO_MAP,
    asFirstSeen: name === 'bad-site',
    fixHref: (id) => `/fix/${id}`,
  });
  return { d, v };
}

/** The bad site's Fix now fixes, in the order `triage` lists them. */
const FIX_NOW = view('bad-site').v.triage.fixNow;

function setEffect(f: Fix, seo: number | null, ai: number | null) {
  Object.assign(f.effect, {
    technical_seo: seo,
    technical_seo_pending_on: seo === null ? ['grade_refused'] : [],
    ai_readability: ai,
    ai_readability_pending_on: ai === null ? ['too_few_crawlers_measured'] : [],
    absorbed_by: null,
  });
}

/** Every fix at no effect, then the ones named by `effects` at theirs. */
const effects =
  (of: Record<string, [seo: number | null, ai: number | null]>) => (d: FixtureDataset) => {
    for (const f of d.fixes) setEffect(f, ...(of[f.id] ?? ([0, 0] as [number, number])));
  };

/** The verdict and the card name fix `id`. */
function expectRecommended({ d, v }: { d: FixtureDataset; v: ResultView }, id: string) {
  const { title } = d.fixes.find((f) => f.id === id)!;
  expect(v.first).toMatchObject({ kind: 'fix', title, href: `/fix/${id}` });
  expect(v.decision.verdict).toBe(`The most important confirmed finding: ${title}`);
}

/** The verdict and the card both say no fix moves a grade, and neither names a fix. */
function expectNone({ d, v }: { d: FixtureDataset; v: ResultView }) {
  if (v.first.kind === 'fix') throw new Error('a fix is recommended');
  expect(v.first.label).toBe('If you fix one thing today');
  expect(v.first.title).toBe(NONE);
  expect(v.first.action).toBeNull();
  expect(v.first).not.toHaveProperty('prompt');
  expect(v.first).not.toHaveProperty('href');
  expect(v.decision.verdict).toBe(NONE);
  for (const f of d.fixes) expect(JSON.stringify(v.first)).not.toContain(f.title);
}

describe('the recommended fix', () => {
  it('the bad site has several fixes to choose from', () => {
    expect(FIX_NOW.length).toBeGreaterThan(2);
  });

  it('skips the first fix when it has no measurable effect, for the highest that has one', () => {
    const [a, b, c] = FIX_NOW as [string, string, string];
    const r = view('bad-site', effects({ [b]: [1, 0], [c]: [2, 5] }));
    expect(points(r.d.fixes.find((f) => f.id === a)!, r.d.fixes)).toBe('No measurable effect');
    expectRecommended(r, c);
  });

  it('is the one with the highest effect across both grades, wherever it is listed', () => {
    for (const best of FIX_NOW) {
      const r = view(
        'bad-site',
        effects(Object.fromEntries(FIX_NOW.map((id) => [id, id === best ? [4, 4] : [6, 1]]))),
      );
      expectRecommended(r, best);
    }
  });

  it('is never one listed first in Fix now with no gain on either grade', () => {
    // The first has nothing estimated (0), the second a gain on one grade and a larger loss on the
    // other (below 0), so the order of Fix now puts the first ahead.
    const [a, b] = FIX_NOW as [string, string];
    const r = view('bad-site', effects({ [b]: [3, -5] }));
    expect(r.v.triage.fixNow.indexOf(a)).toBeLessThan(r.v.triage.fixNow.indexOf(b));
    expectRecommended(r, b);
  });

  it('breaks a tie by the order of the fixes', () => {
    const r = view('bad-site', effects(Object.fromEntries(FIX_NOW.map((id) => [id, [2, 2]]))));
    expectRecommended(r, r.v.triage.fixNow[0]!);
  });
});

describe('fixes that move no grade', () => {
  it.each([
    ['at zero', 0, 0],
    ['below zero', -1, -2],
    ['not estimated', null, null],
    ['too small to print', 0.001, 0],
  ])('%s: the verdict and the card both say so, and recommend none', (_name, seo, ai) => {
    const r = view('bad-site', (d) => {
      for (const f of d.fixes) setEffect(f, seo, ai);
    });
    expect(r.v.fixes!.total).toBeGreaterThan(0);
    expect(r.v.triage.fixNow.length).toBeGreaterThan(0);
    expectNone(r);
  });

  it('is not said while a fix held for review would move one', () => {
    const [held] = FIX_NOW as [string];
    const { v } = view('bad-site', (d) => {
      effects({ [held]: [5, 0] })(d);
      d.fixes.find((f) => f.id === held)!.packet = null;
    });
    expect(v.first.kind).toBe('review');
    expect(v.first.title).not.toBe(NONE);
    expect(v.decision.verdict).toBe(v.first.title);
  });

  it('the review card names an opportunity that moves a grade, not a held fix that does not', () => {
    const [held, opportunity] = FIX_NOW as [string, string];
    const { d, v } = view('bad-site', (x) => {
      effects({ [opportunity]: [5, 0] })(x);
      x.fixes.find((f) => f.id === held)!.packet = null;
      x.fixes.find((f) => f.id === opportunity)!.recommendation_class = 'best_practice';
    });
    if (v.first.kind !== 'review') throw new Error(`got ${v.first.kind}`);
    expect(v.triage.needsReview.map((r) => r.id)).toContain(held);
    expect(v.first.action).toEqual({
      label: `Review: ${d.fixes.find((f) => f.id === opportunity)!.title}`,
      href: `/fix/${opportunity}`,
    });
  });
});

describe('the edge fix to confirm', () => {
  const edge = (d: FixtureDataset) => d.fixes.find((f) => f.id === EDGE)!;

  it('stays first while its effect is not measured', () => {
    const { v } = view('challenged-site', (d) => setEffect(edge(d), 0, null));
    expect(v.first.kind === 'fix' && v.first.confirm).toBeTruthy();
    expect(v.first).toMatchObject({ href: `/fix/${EDGE}` });
    expect(v.decision.verdict).toBe(`The most important finding to confirm: ${v.first.title}`);
  });

  it('gives way to a fix that moves a grade when it has no measurable effect', () => {
    const other = structuredClone(
      fixture('bad-site').fixes.find(
        (f) => FIX_NOW.includes(f.id) && f.type !== 'edge_rule_blocks_crawler',
      )!,
    );
    const r = view('challenged-site', (d, c) => {
      setEffect(edge(d), 0, 0);
      setEffect(other, 3, 0);
      Object.assign(other, {
        site_id: c.site_id,
        number: 990,
        first_seen_check_id: c.id,
        last_measured_check_id: c.id,
      });
      d.fixes.push(other);
    });
    expect(r.v.triage.fixNow[0]).toBe(EDGE);
    expectRecommended(r, other.id);
  });

  it('is not recommended when it has no measurable effect and nothing else moves a grade', () => {
    expectNone(
      view('challenged-site', (d) => {
        for (const f of d.fixes) setEffect(f, 0, 0);
      }),
    );
  });
});

describe('a page whose content appears only after JavaScript runs', () => {
  it('keeps its own verdict, and its card follows the choice', () => {
    const { v } = view('bad-site', (d, c) => {
      const page = d.page_results.find((p) => p.check_id === c.id && p.without_js)!;
      page.without_js!.state = 'empty_shell';
      d.page_results = [page];
      c.coverage!.pages_crawled = 1;
      for (const f of d.fixes) setEffect(f, 0, 0);
    });
    expect(v.emptyPage).toBe(true);
    expect(v.decision.verdict).toMatch(/The content appears only after JavaScript runs\.$/);
    expect(v.first.title).toBe(NONE);
  });
});
