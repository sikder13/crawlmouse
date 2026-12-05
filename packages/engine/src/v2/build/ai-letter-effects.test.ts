/**
 * Fix effects over the AI letter from Access, Readable and Signals (CTO notes 058 and 061): an AI
 * effect is the change in the three-part total, and a content fix's AI effect still waits on
 * `check_not_scored`. The effects are computed by the order-and-sum rule of grade/effects.ts with the
 * letter's scorer; with the four-part scorer the same function gives exactly effects.ts's numbers on
 * the grade guard's example sites, and the three-part figures are checked against numbers worked by
 * hand from the crawler tallies.
 */
import { describe, expect, it } from 'vitest';
import { guardInputs } from '../../../fixtures/v2/grade/guard.js';
import { effectsOf, type FixRecord } from '../grade/effects.js';
import { aiFrom, gradeCheck } from '../grade/index.js';
import { aiLetterFrom } from './ai-letter.js';
import { effectsWith, fixRecordsOf } from './ai-letter-effects.js';

function site(name: string) {
  const { input, access = [] } = guardInputs()[name]!;
  const grades = gradeCheck(input);
  const fixes = fixRecordsOf(grades, access, input.structure, []).filter(
    (f) => f.record.state === 'detected',
  );
  return { grades, fixes };
}

const NAMES = Object.keys(guardInputs());
const BLOCKED = 'blog: a crawler blocked, one served thin, 8 openings without an answer, 2 orphans';

const typeOf = (f: FixRecord) => f.record.type;

describe('the order-and-sum rule with a scorer given', () => {
  it.each(NAMES)('with the four-part scorer, gives effects.ts’s effects exactly: %s', (name) => {
    const { grades, fixes } = site(name);
    const theirs = effectsOf(grades.inputs, fixes);
    const ours = effectsWith(grades.inputs, fixes, aiFrom);
    expect([...ours.byFix]).toEqual([...theirs.byFix]);
    expect(ours.overview).toEqual(theirs.overview);
  });

  it('lists the records in detectorOutcomes’ order: structure, access, content, rendered', () => {
    const { grades, fixes } = site(BLOCKED);
    const families = fixes.map((f) => f.family);
    const order = ['structure', 'access', 'content', 'rendered'];
    expect(families).toEqual([...families].sort((a, b) => order.indexOf(a) - order.indexOf(b)));
    expect(new Set(families)).toEqual(new Set(['structure', 'access', 'content']));
    expect(grades.inputs.ai.crawlers.length).toBeGreaterThan(0);
  });
});

describe('the effects over the three-part letter', () => {
  it('the edge fix moves the letter by the hand-worked figure, where the four-part grade states none', () => {
    // Scored crawlers' shares: OAI-SearchBot 1, ChatGPT-User 0.5 (served thin), Claude-SearchBot 1,
    // PerplexityBot 0 (blocked by a user-agent rule). Access = 40 × 2.5/4 = 25; Readable 30; Signals 5.
    // Letter: (25 + 30 + 5) × 100/80 = 75. Unblocked, PerplexityBot's share is 1: Access = 40 × 3.5/4
    // = 35, letter (35 + 30 + 5) × 100/80 = 87.5. Ranked first, the fix's effect is 87.5 − 75 = 12.5.
    const { grades, fixes } = site(BLOCKED);
    expect(aiLetterFrom(grades.inputs.ai).total).toBe(75);
    const edge = fixes.find((f) => typeOf(f) === 'edge_rule_blocks_crawler')!;
    const on = effectsWith(grades.inputs, fixes, aiLetterFrom).byFix.get(edge.record.fingerprint)!;
    expect(on.rank).toBe(1);
    expect(on.effect).toMatchObject({ ai_readability: 12.5, ai_readability_pending_on: [] });
    const off = effectsOf(grades.inputs, fixes).byFix.get(edge.record.fingerprint)!;
    expect(off.effect).toMatchObject({
      ai_readability: null,
      ai_readability_pending_on: ['quotable_unmeasured'],
    });
  });

  it('a content fix’s AI effect waits on check_not_scored alone, and is not estimated', () => {
    const { grades, fixes } = site(BLOCKED);
    const content = fixes.filter((f) => f.family === 'content');
    expect(content.length).toBeGreaterThan(0);
    const on = effectsWith(grades.inputs, fixes, aiLetterFrom);
    for (const f of content)
      expect(on.byFix.get(f.record.fingerprint)!.effect).toMatchObject({
        ai_readability: null,
        ai_readability_pending_on: ['check_not_scored'],
      });
  });

  it('a structure fix states an AI effect of 0: it moves none of the three parts', () => {
    const { grades, fixes } = site(BLOCKED);
    const structure = fixes.filter((f) => f.family === 'structure');
    expect(structure.length).toBeGreaterThan(0);
    const on = effectsWith(grades.inputs, fixes, aiLetterFrom);
    for (const f of structure)
      expect(on.byFix.get(f.record.fingerprint)!.effect).toMatchObject({
        ai_readability: 0,
        ai_readability_pending_on: [],
      });
  });

  it('the overview is the letter with every fix applied less the letter as checked', () => {
    const { grades, fixes } = site(BLOCKED);
    const on = effectsWith(grades.inputs, fixes, aiLetterFrom);
    // Content fixes move no score and are left out of the projection: 87.5 − 75.
    expect(on.overview).toMatchObject({ ai_readability: 12.5, ai_readability_pending_on: [] });
  });

  it('on a letter withheld for Access, every effect waits on the Access reason, not Quotable', () => {
    const { grades, fixes } = site('blog: one scored crawler measured');
    expect(aiLetterFrom(grades.inputs.ai).withheld_reasons).toEqual(['too_few_crawlers_measured']);
    const on = effectsWith(grades.inputs, fixes, aiLetterFrom);
    expect(fixes.length).toBeGreaterThan(0);
    for (const f of fixes) {
      const e = on.byFix.get(f.record.fingerprint)!.effect;
      expect(e.ai_readability).toBeNull();
      expect(e.ai_readability_pending_on).toContain('too_few_crawlers_measured');
      expect(e.ai_readability_pending_on).not.toContain('quotable_unmeasured');
    }
  });
});
