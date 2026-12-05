/**
 * The copy of the AI letter from Access, Readable and Signals (CTO notes 058 and 061), rendered from
 * the check's own `ai_readability.total_from` (OPERATING-RULES §10): the letter's line names the parts
 * the total is from, and the content checks are "not yet in the score" where the letter's parts are
 * listed. A grade without `total_from` (every check graded before the switch) reads as before.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { AiReadability, Check, FixtureDataset } from '@crawlmouse/types/v2';
import { findCheck, fixture, type FixtureName } from '../fixtures';
import { helpArticles } from '../help/articles';
import { aiLetterBasis, NOT_YET_IN_THE_SCORE } from '../sentences';
import { resultView, type DoorView, type ResultView } from './result';

const BUILT = fixture('built-site').checks[0]!.id;
const NO_MAP = { nodes: [], positions: {} };
const PARTS = { access: 40, readable: 30, signals: 10 } as const;

/** The built site's check graded at an AI-letter version: 37.2 + 30 + 10 → 96.5, an A. */
function threePart(c: Check): AiReadability {
  const ai = c.ai_readability!;
  return {
    ...ai,
    withheld: false,
    withheld_reasons: [],
    total: 96.5,
    grade: 'A',
    access_range: null,
    components: ai.components as Extract<AiReadability, { withheld: false }>['components'],
    total_from: { ...PARTS },
  };
}

function view(edit: (c: Check, d: FixtureDataset) => void = () => {}): ResultView {
  const d = structuredClone(fixture('built-site'));
  edit(findCheck(d, BUILT), d);
  return resultView(d, BUILT, { map: NO_MAP });
}
const door = (v: ResultView, title: string): DoorView => v.doors.find((x) => x.title === title)!;
const CONTENT = 'Content an answer engine can quote';

describe('the letter’s line: what the AI letter is from', () => {
  it('names the three parts and the content checks not yet in the score', () => {
    const d = fixture('built-site');
    expect(aiLetterBasis(threePart(findCheck(d, BUILT)))).toBe(
      'From crawler access, what a reader gets without JavaScript and AI signals. The content checks are not yet in the score.',
    );
  });

  it('is null for a grade from all four parts: every grade the fixtures hold', () => {
    const names: FixtureName[] = ['bad-site', 'clean-site', 'challenged-site', 'built-site'];
    const grades = names.flatMap((n) =>
      fixture(n).checks.flatMap((c) => (c.ai_readability ? [c.ai_readability] : [])),
    );
    expect(grades.length).toBeGreaterThan(10);
    for (const g of grades) expect(aiLetterBasis(g)).toBeNull();
  });

  it('names a part exactly when the record lists it, and the content checks exactly when it does not', () => {
    const d = fixture('built-site');
    const base = threePart(findCheck(d, BUILT));
    const phrase = {
      access: 'crawler access',
      readable: 'what a reader gets without JavaScript',
      signals: 'AI signals',
    } as const;
    fc.assert(
      fc.property(
        fc.subarray(['access', 'readable', 'signals'] as const, { minLength: 1 }),
        (ks) => {
          const from = Object.fromEntries(ks.map((k) => [k, PARTS[k]]));
          const line = aiLetterBasis({ ...base, total_from: from } as AiReadability)!;
          const [lead, rest] = line.split('. ');
          for (const k of ['access', 'readable', 'signals'] as const) {
            expect(lead!.includes(phrase[k])).toBe(ks.includes(k));
            expect(rest!.toLowerCase().includes(phrase[k].toLowerCase())).toBe(!ks.includes(k));
          }
          expect(rest!.toLowerCase()).toContain('the content checks');
          expect(rest!.endsWith(`are ${NOT_YET_IN_THE_SCORE}.`)).toBe(true);
        },
      ),
    );
  });
});

describe('the Result screen', () => {
  it('draws the line under the AI letter, and on no grade without total_from', () => {
    const on = view((c) => {
      c.ai_readability = threePart(c);
    });
    expect(on.grades[1]).toMatchObject({ letter: 'A', score: 96.5 });
    expect(on.grades[1]!.basis).toBe(
      aiLetterBasis(threePart(findCheck(fixture('built-site'), BUILT))),
    );
    expect(on.grades[0]!.basis).toBeNull();
    const off = view();
    expect(off.grades.map((g) => g.basis)).toEqual([null, null]);
  });

  it('labels the content door “not yet in the score” when the letter leaves Quotable out', () => {
    const on = view((c) => {
      c.ai_readability = threePart(c);
    });
    expect(door(on, CONTENT).pill).toEqual({ state: 'neutral', label: NOT_YET_IN_THE_SCORE });
    expect(door(view(), CONTENT).pill).toEqual({ state: 'neutral', label: 'not scored yet' });
  });

  it('keeps a content door with a score of its own, and says it is not yet in the letter', () => {
    const on = view((c) => {
      c.ai_readability = threePart(c);
      c.content = { ...c.content!, score: 70, score_withheld: null };
    });
    expect(door(on, CONTENT).pill.label).toBe('70 / 100');
    expect(door(on, CONTENT).footer).toMatch(/· Not yet in the AI readability score$/);
    const off = view((c) => {
      c.content = { ...c.content!, score: 70, score_withheld: null };
    });
    expect(door(off, CONTENT).footer).not.toMatch(/Not yet in/);
  });
});

describe('the help article on how grades are calculated', () => {
  const article = (aiLetter: boolean) =>
    helpArticles({ aiLetter }).find((a) => a.slug === 'how-grades-are-calculated')!;
  const text = (aiLetter: boolean) =>
    article(aiLetter)
      .blocks.flatMap((b) =>
        b.kind === 'paragraph' || b.kind === 'list'
          ? (b.kind === 'paragraph' ? b.sentences : b.items).map((s) => s.text)
          : b.kind === 'heading'
            ? [b.text]
            : [],
      )
      .join('\n');

  it('off, is the article as today', () => {
    expect(helpArticles({ aiLetter: false })).toEqual(helpArticles());
    expect(text(false)).toContain('AI readability adds four parts:');
    expect(text(false)).toContain('graded once its content part can be measured');
  });

  it('on, gives the letter from three parts scaled to 100, and Quotable not yet in the score', () => {
    const t = text(true);
    expect(t).toContain('AI readability adds three parts, scaled from 80 points to 100:');
    expect(t).toContain('Access, up to 40 points:');
    expect(t).toContain('Readable, up to 30 points:');
    expect(t).toContain('Signals, up to 10 points:');
    expect(t).toContain(
      `Quotable, up to 20 points: the content checks that count toward the grade. It is shown, and ${NOT_YET_IN_THE_SCORE}.`,
    );
    // Quotable withholds nothing: its reason is not among those that withhold the letter
    expect(t).not.toContain('graded once its content part can be measured');
  });
});
