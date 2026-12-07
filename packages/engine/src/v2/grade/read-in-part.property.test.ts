/**
 * What reading the kept part of a page read in part (`json_ld_kept`, note 090) can change about a
 * check, and what it cannot (note 094). A check graded from rows that carry no `json_ld_kept` (every
 * stored row, and every row of a worker without it) is graded as before; the same check graded with
 * the kept parts read may differ only where the earlier one could not decide schema.org, and then its
 * AI letter was withheld, under both formulas. So no grade measured on both checks moves, and the
 * diff, which compares only grades measured on both (diff/changes.ts `gradeRow`), writes no row for
 * our change of reader.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { JsonLdKept } from '@crawlmouse/types/v2';
import { csrSite } from '../../../fixtures/v2/grade/sites.js';
import { aiLetterFrom } from '../build/ai-letter.js';
import { aiFrom, gradeCheck } from './index.js';

const base = csrSite(0.31);
const urls = base.pages.map((p) => p.url);
const typed = base.content.get(base.homepage_url)!.json_ld;

const KEPT = fc.constantFrom<JsonLdKept | 'not_recorded'>(
  'present',
  'absent',
  'cut_in_block',
  'cut_in_head',
  'not_recorded',
);

/**
 * How one graded page was read: whole, with or without JSON-LD (and a stray kept-part state the
 * engine must ignore, as the worker writes one only for a page read in part); or in part, with what
 * its part said.
 */
// Weighted toward pages read whole and unmarked, so the generator reaches a check whose schema.org
// is decided `not_detected` without the kept parts (a uniform draw almost never did, and a mutation
// that read a stray kept part survived).
const PAGE = fc.oneof(
  {
    weight: 5,
    arbitrary: fc.record({
      whole: fc.integer({ min: 0, max: 9 }).map((n) => n === 0),
      stray: KEPT,
    }),
  },
  { weight: 1, arbitrary: fc.record({ in_part: KEPT }) },
);

const CHECK = fc.record({
  pages: fc.array(PAGE, { minLength: urls.length, maxLength: urls.length }),
  contentSignal: fc.boolean(),
});

type Check = typeof CHECK extends fc.Arbitrary<infer T> ? T : never;

function grades({ pages, contentSignal }: Check) {
  const content = new Map(base.content);
  const kept = new Map<string, JsonLdKept>();
  pages.forEach((how, i) => {
    const url = urls[i]!;
    if ('whole' in how) {
      content.set(url, { ...content.get(url)!, json_ld: how.whole ? typed : [] });
      if (how.stray !== 'not_recorded') kept.set(url, how.stray);
    } else {
      content.delete(url);
      if (how.in_part !== 'not_recorded') kept.set(url, how.in_part);
    }
  });
  const input = {
    ...base,
    content,
    robots_txt: contentSignal ? base.robots_txt : 'User-agent: *\nAllow: /',
  };
  return { before: gradeCheck(input), after: gradeCheck({ ...input, json_ld_kept: kept }) };
}

const schemaOf = (g: ReturnType<typeof gradeCheck>) =>
  g.signals.find((s) => s.signal === 'schema_org')!.state;

describe('reading the kept part of a page read in part', () => {
  it('the fixture marks a page with a typed node, so the generator reaches every schema.org state', () => {
    expect(typed.length).toBeGreaterThan(0);
    const states = new Set(
      fc.sample(CHECK, { numRuns: 400, seed: 94 }).map((c) => schemaOf(grades(c).after)),
    );
    expect([...states].sort()).toEqual(['detected', 'indeterminate', 'not_detected']);
  });

  it('changes nothing about a check whose schema.org was decided without it', () => {
    fc.assert(
      fc.property(CHECK, (c) => {
        const { before, after } = grades(c);
        if (schemaOf(before) === 'indeterminate') return;
        expect(schemaOf(after)).toBe(schemaOf(before));
        expect(after.ai_readability).toEqual(before.ai_readability);
        expect(aiLetterFrom(after.inputs.ai)).toEqual(aiLetterFrom(before.inputs.ai));
      }),
      { numRuns: 500 },
    );
  });

  it('never moves a grade measured on the check graded without it, under either formula', () => {
    fc.assert(
      fc.property(CHECK, (c) => {
        const { before, after } = grades(c);
        // the Technical SEO grade does not read JSON-LD
        expect(after.technical_seo).toEqual(before.technical_seo);
        for (const letter of [aiFrom, aiLetterFrom]) {
          const was = letter(before.inputs.ai);
          if (!was.withheld) expect(letter(after.inputs.ai)).toEqual(was);
        }
      }),
      { numRuns: 500 },
    );
  });

  it('where it decides schema.org, the earlier AI letter was withheld for Signals, under either formula', () => {
    let reached = 0;
    fc.assert(
      fc.property(CHECK, (c) => {
        const { before, after } = grades(c);
        if (schemaOf(before) !== 'indeterminate' || schemaOf(after) === 'indeterminate') return;
        reached += 1;
        for (const letter of [aiFrom, aiLetterFrom]) {
          expect(letter(before.inputs.ai).withheld_reasons).toContain('signals_unmeasured');
        }
      }),
      { numRuns: 500 },
    );
    expect(reached).toBeGreaterThan(0);
  });
});
