/**
 * The AI letter is withheld, as `too_few_pages_read`, when the crawl was cut short before it read
 * MIN_GRADEABLE_PAGES (5) gradeable pages: the case Technical SEO refuses as `too_few_gradeable_pages`
 * (refusal.ts). A complete crawl of a small site, refused as `site_too_small_to_measure`, keeps its
 * letter: every page the site has was read. Each case is graded twice, cut short and not, so what the
 * rule keys on (the crawl cut short, the gradeable count) is the only thing that differs.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { AiReadability } from '@crawlmouse/types/v2';
import { guardInputs } from '../../../fixtures/v2/grade/guard.js';
import { blogSite } from '../../../fixtures/v2/grade/sites.js';
import { aiLetterFrom } from '../build/ai-letter.js';
import { effectsWith, fixRecordsOf } from '../build/ai-letter-effects.js';
import { effectsOf } from './effects.js';
import { aiFrom, gradeCheck, type GradeInput } from './index.js';

type Truncated = boolean | null;

/** A site of `graded` gradeable pages (a homepage and its posts), every component measurable. */
function check(
  graded: number,
  crawlTruncated: Truncated,
  opts: { excluded?: number; edges?: 'none'; contentSignal?: boolean } = {},
) {
  const { input } = blogSite(graded - 1, 0);
  const g: GradeInput = {
    ...input,
    edges: opts.edges === 'none' ? [] : input.edges,
    robots_txt: opts.contentSignal
      ? '# Content-Signal: search=yes, ai-input=yes\nUser-agent: *'
      : '',
    refusal: { excludedPageCount: opts.excluded ?? 0, estimateSource: 'frontier', crawlTruncated },
  };
  return gradeCheck(g);
}

const triggers = (g: ReturnType<typeof gradeCheck>) => g.technical_seo.refusal.triggers;
const FORMULAS = { 'four parts (aiFrom)': aiFrom, 'three parts (aiLetterFrom)': aiLetterFrom };

describe('too_few_pages_read: a crawl cut short before five gradeable pages', () => {
  it('the fixture: a complete 4-page crawl gives the letter at three parts, so only the rule can withhold it', () => {
    const g = check(4, false);
    expect(g.inputs.seo.pages).toHaveLength(4);
    expect(triggers(g)).toEqual(['site_too_small_to_measure']);
    expect(aiLetterFrom(g.inputs.ai)).toMatchObject({ withheld: false, withheld_reasons: [] });
  });

  it('4 gradeable pages, cut short: Technical SEO refused for too_few_gradeable_pages and the AI letter withheld, under both formulas', () => {
    const cut = check(4, true);
    const whole = check(4, false);
    expect(triggers(cut)).toContain('too_few_gradeable_pages');
    for (const [name, letter] of Object.entries(FORMULAS)) {
      const a = letter(cut.inputs.ai);
      const b = letter(whole.inputs.ai);
      expect(a.withheld, name).toBe(true);
      expect(a.withheld_reasons, name).toEqual(['too_few_pages_read', ...b.withheld_reasons]);
      expect(a.total, name).toBeNull();
      expect(a.grade, name).toBeNull();
      // what was measured is kept and shown; only the letter is not asserted
      expect(a.components, name).toEqual(b.components);
    }
    expect(cut.ai_readability).toEqual(aiFrom(cut.inputs.ai));
  });

  it('5 gradeable pages, cut short: not refused for pages, and the letter is the same as a complete crawl’s', () => {
    const cut = check(5, true);
    expect(triggers(cut)).not.toContain('too_few_gradeable_pages');
    for (const [name, letter] of Object.entries(FORMULAS)) {
      expect(letter(cut.inputs.ai), name).toEqual(letter(check(5, false).inputs.ai));
    }
    expect(aiLetterFrom(cut.inputs.ai).withheld).toBe(false);
  });

  it('a crawl whose truncation is not known is treated as cut short, as Technical SEO treats it', () => {
    const unknown = check(3, null);
    expect(triggers(unknown)).toContain('too_few_gradeable_pages');
    expect(aiLetterFrom(unknown.inputs.ai).withheld_reasons).toEqual(['too_few_pages_read']);
  });

  it('a COMPLETE crawl of a small site (site_too_small_to_measure) keeps its letter: the site was read whole', () => {
    for (const n of [1, 2, 3, 4]) {
      const g = check(n, false);
      expect(triggers(g), `${n} pages`).toContain('site_too_small_to_measure');
      expect(aiLetterFrom(g.inputs.ai).withheld_reasons, `${n} pages`).not.toContain(
        'too_few_pages_read',
      );
    }
    expect(aiLetterFrom(check(4, false).inputs.ai).withheld).toBe(false);
  });

  it('a complete crawl whose graded pages our exclusions cut below five (too_few_gradeable_after_exclusion) keeps its letter: nothing was left unread', () => {
    const g = check(3, false, { excluded: 4 });
    expect(triggers(g)).toEqual(['too_few_gradeable_after_exclusion']);
    expect(aiLetterFrom(g.inputs.ai)).toMatchObject({ withheld: false, withheld_reasons: [] });
  });

  it('refused for another reason (no_observed_links), with five or more pages: the rule does not fire, whatever the truncation', () => {
    const cut = check(6, true, { edges: 'none' });
    expect(triggers(cut)).toContain('no_observed_links');
    expect(triggers(cut)).not.toContain('too_few_gradeable_pages');
    expect(aiLetterFrom(cut.inputs.ai)).toEqual(
      aiLetterFrom(check(6, false, { edges: 'none' }).inputs.ai),
    );
    expect(aiLetterFrom(cut.inputs.ai).withheld_reasons).not.toContain('too_few_pages_read');
  });

  it('it is named first, beside the reasons a component gives', () => {
    const { input } = blogSite(2, 0);
    const unrendered = gradeCheck({
      ...input,
      pages: input.pages.map((p) => ({ ...p, without_js: null })),
      refusal: { excludedPageCount: 0, estimateSource: 'frontier', crawlTruncated: true },
    });
    expect(aiLetterFrom(unrendered.inputs.ai).withheld_reasons).toEqual([
      'too_few_pages_read',
      'readable_unmeasured',
    ]);
  });

  it('a fix cannot clear it: a regrade keeps the inputs’ cut_short', () => {
    const cut = check(4, true);
    expect(cut.inputs.ai.cut_short).toBe(true);
    expect(check(4, false).inputs.ai.cut_short).toBe(false);
    expect(check(5, true).inputs.ai.cut_short).toBe(false);
  });
});

describe('the rule moves no letter but a cut-short crawl of fewer than five gradeable pages (property)', () => {
  const CASE = fc.record({
    graded: fc.integer({ min: 1, max: 9 }),
    truncated: fc.constantFrom<Truncated>(true, false, null),
    excluded: fc.integer({ min: 0, max: 6 }),
    contentSignal: fc.boolean(),
  });

  it('cut short (or unknown) and under five: withheld for too_few_pages_read first, components and the other reasons as a complete crawl’s; otherwise identical to it', () => {
    let fired = 0;
    let kept = 0;
    fc.assert(
      fc.property(CASE, ({ graded, truncated, excluded, contentSignal }) => {
        const opts = { excluded, contentSignal };
        const subject = check(graded, truncated, opts);
        const complete = check(graded, false, opts);
        // independent of the code under test: the floor is five, and a complete crawl is not cut short
        const fires = truncated !== false && graded < 5;
        for (const letter of Object.values(FORMULAS)) {
          const a: AiReadability = letter(subject.inputs.ai);
          const b: AiReadability = letter(complete.inputs.ai);
          expect(b.withheld_reasons).not.toContain('too_few_pages_read');
          if (fires) {
            expect(a.withheld).toBe(true);
            expect(a.withheld_reasons).toEqual(['too_few_pages_read', ...b.withheld_reasons]);
            expect(a.components).toEqual(b.components);
          } else {
            expect(a).toEqual(b);
          }
        }
        if (fires) fired += 1;
        else kept += 1;
      }),
      { numRuns: 300 },
    );
    expect(fired).toBeGreaterThan(0);
    expect(kept).toBeGreaterThan(0);
  });
});

describe('fix effects on a crawl cut short: every AI effect waits on too_few_pages_read', () => {
  // A guard site with structure, access and content fixes.
  const BLOCKED =
    'blog: a crawler blocked, one served thin, 8 openings without an answer, 2 orphans';
  const { input, access = [] } = guardInputs()[BLOCKED]!;
  const grades = gradeCheck(input);
  const fixes = fixRecordsOf(grades, access, input.structure, []).filter(
    (f) => f.record.state === 'detected',
  );
  const cut = { ...grades.inputs, ai: { ...grades.inputs.ai, cut_short: true } };
  const RUNS = {
    'four parts (effects.ts effectsOf)': (i: typeof cut) => effectsOf(i, fixes),
    'three parts (effectsWith aiLetterFrom)': (i: typeof cut) =>
      effectsWith(i, fixes, aiLetterFrom),
  };

  it.each(Object.entries(RUNS))('%s: on the complete crawl, no effect waits on it', (_n, run) => {
    expect(grades.inputs.ai.cut_short).toBe(false);
    const e = run(grades.inputs);
    expect(fixes.length).toBeGreaterThan(0);
    expect(e.byFix.size).toBe(fixes.length);
    for (const { effect } of e.byFix.values()) {
      expect(effect.ai_readability_pending_on).not.toContain('too_few_pages_read');
    }
  });

  it('on the complete crawl, some fix moves the three-part letter (every guard site’s four-part grade is withheld for Quotable)', () => {
    const run = RUNS['three parts (effectsWith aiLetterFrom)'];
    const moved = [...run(grades.inputs).byFix.values()];
    expect(moved.filter((e) => e.effect.ai_readability !== null).length).toBeGreaterThan(0);
  });

  it.each(Object.entries(RUNS))(
    '%s: cut short, no fix moves the AI grade, and each waits on it',
    (_n, run) => {
      const e = run(cut);
      expect(e.byFix.size).toBe(fixes.length);
      for (const { effect } of e.byFix.values()) {
        expect(effect.ai_readability).toBeNull();
        expect(effect.ai_readability_pending_on).toContain('too_few_pages_read');
      }
      expect(e.overview.ai_readability).toBeNull();
    },
  );
});
