/**
 * CC-32 D4: an estimated effect at or below zero is shown as no measurable effect, never with a minus
 * sign or "lower", in every printer of a fix's effect: the fixes table (`points`), the open fix and the
 * fix page (`effectOf`), the segment's Pro rows (`proPoints`, `groupPoints`), the Result's grouped
 * "N more" row and its first-fix card. The engine's number is not changed, and neither is the order.
 *
 * The table below is written by hand from the rule, row by row; it is not computed from the code.
 */
import type { Fix, FixSection } from '@crawlmouse/types/v2';
import { describe, expect, it } from 'vitest';
import { findCheck, fixture } from '../fixtures';
import {
  formatPoints,
  groupSum,
  NO_EFFECT,
  NO_EFFECT_SHORT,
  scoreAfter,
  scoreMoveText,
} from './effect-headline';
import { points, restPoints, resultView } from './result';
import { effectOf, groupPoints, proPoints } from './segment/fixes';
import { FIRST_AUDIT } from './segment/test-helpers';

type Value = number | null;
const VALUES: readonly Value[] = [null, -1, 0, 0.01, 3];

const base = fixture('bad-site').fixes[0]!;
function fixWith(ai: Value, seo: Value, section: FixSection): Fix {
  return {
    ...base,
    section,
    effect: {
      ...base.effect,
      ai_readability: ai,
      ai_readability_pending_on: ai === null ? ['too_few_crawlers_measured'] : [],
      technical_seo: seo,
      technical_seo_pending_on: seo === null ? ['grade_refused'] : [],
      absorbed_by: null,
    },
  };
}

const WAIT = 'AI not yet estimated';
const NOT_EST = 'SEO not estimated';
const NME = NO_EFFECT_SHORT;

/** `points` by hand: rows are AI ∈ VALUES, columns Technical SEO ∈ VALUES. */
const TABLE: Record<'crawler_access' | 'structure', string[][]> = {
  crawler_access: [
    [WAIT, WAIT, WAIT, WAIT, WAIT],
    [NOT_EST, NME, NME, '+0.01 SEO', '+3 SEO'],
    [NOT_EST, NME, NME, '+0.01 SEO', '+3 SEO'],
    ['+0.01 AI', '+0.01 AI', '+0.01 AI', '+0.01 AI', '+0.01 AI'],
    ['+3 AI', '+3 AI', '+3 AI', '+3 AI', '+3 AI'],
  ],
  structure: [
    [NOT_EST, WAIT, WAIT, '+0.01 SEO', '+3 SEO'],
    [NOT_EST, NME, NME, '+0.01 SEO', '+3 SEO'],
    [NOT_EST, NME, NME, '+0.01 SEO', '+3 SEO'],
    ['+0.01 AI', '+0.01 AI', '+0.01 AI', '+0.01 AI', '+0.01 AI'],
    ['+3 AI', '+3 AI', '+3 AI', '+3 AI', '+3 AI'],
  ],
};

/** Nothing a printer gives may read as a loss, or as a signed zero. */
const NEVER = /[−-]\s?\d|\blower\b|\+-|\+0(?![.\d])/;

describe('formatPoints and groupSum', () => {
  it('give a figure above zero only', () => {
    expect([0.01, 3].map(formatPoints)).toEqual(['+0.01', '+3']);
    expect([0, -0.01, -1].map(formatPoints)).toEqual([null, null, null]);
  });

  it('print a sum to two decimal places, as a grade is given', () => {
    // Each of these sums is one binary fraction away from its decimal value.
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(formatPoints(0.1 + 0.2)).toBe('+0.3');
    expect(formatPoints(2.7399999999999998)).toBe('+2.74');
    expect(formatPoints(groupSum([1.1, 2.2]))).toBe('+3.3');
    // A half that binary stores just under still rounds up, as the engine's `round` does.
    expect(formatPoints(1.005)).toBe('+1.01');
  });

  it('give no figure for an effect too small to print', () => {
    expect(formatPoints(0.004)).toBeNull();
    expect(formatPoints(0.005)).toBe('+0.01');
  });

  it('give the score after a fix as a whole number, and never above 100', () => {
    expect(81.57 + 1.35).not.toBe(82.92);
    expect(scoreAfter(81.57, 1.35)).toBe(82);
    // 89.6 + 0.3 is still an A-, so it does not read 90.
    expect(scoreAfter(89.6, 0.3)).toBe(89);
    expect(scoreMoveText(81.57, 1.35)).toBe('81 → 82');
    expect(scoreMoveText(40.1, 0.2)).toBe('40, +0.2 points');
    expect(scoreAfter(99.5, 3)).toBe(100);
  });

  it('take each member at 0 before adding', () => {
    expect(groupSum([-2, 3])).toBe(3);
    expect(groupSum([-2, 0])).toBe(0);
    expect(groupSum([])).toBe(0);
  });
});

describe('every printer, over AI and Technical SEO in {null, −1, 0, 0.01, 3}, in an AI and a structure section', () => {
  for (const section of ['crawler_access', 'structure'] as const) {
    VALUES.forEach((ai, i) =>
      VALUES.forEach((seo, j) => {
        it(`${section}: AI ${ai}, Technical SEO ${seo}`, () => {
          const f = fixWith(ai, seo, section);
          const table = points(f, [f]);
          expect(table).toBe(TABLE[section][i]![j]);
          const head = effectOf(f, [f]);
          const pro = proPoints(f, [f]);
          const group = groupPoints([f]);
          for (const text of [table, `${head.points} ${head.unit}`, pro, group]) {
            expect(text).not.toMatch(NEVER);
          }
          // the open fix and the fix page say the same as the table, at length
          if (table === NME) expect(head).toEqual({ points: '—', unit: NO_EFFECT });
          if (table.startsWith('+')) expect(head.points).toBe(table.split(' ')[0]);
          // the Pro row names each figure above zero, and no other
          for (const [v, unit] of [
            [ai, 'AI readability'],
            [seo, 'Technical SEO'],
          ] as const) {
            if (v !== null && v > 0) expect(pro).toContain(`+${v} ${unit}`);
            else expect(pro).not.toContain(unit);
          }
          if (pro.startsWith(NME)) expect(table).toBe(NME);
          if (table === NME) expect(pro).toBe(NME);
        });
      }),
    );
  }
});

describe('a group with a negative member', () => {
  const fix = (ai: Value, seo: Value) => fixWith(ai, seo, 'structure');

  it('counts the member at 0, so it lowers no sum', () => {
    expect(groupPoints([fix(-1, -2), fix(0, 3)])).toBe('+3 Technical SEO together');
    expect(groupPoints([fix(2, -2), fix(1, 3)])).toBe(
      '+3 Technical SEO, +3 AI readability together',
    );
    expect(groupPoints([fix(-5, 0), fix(3, 0)])).toBe('+3 AI readability together');
  });

  it('prints a sum of 0 as no measurable effect', () => {
    expect(groupPoints([fix(-1, -2), fix(0, 0)])).toBe(NME);
    expect(groupPoints([fix(null, -2), fix(null, 0)])).toBe(
      `${NME}; AI effect not yet estimated for 2`,
    );
  });

  it('keeps "no estimated effect" when nothing was estimated', () => {
    expect(groupPoints([fix(null, null)])).toBe(
      'no estimated effect; Technical SEO effect not estimated for 1; AI effect not yet estimated for 1',
    );
  });
});

describe('the Result, built from a fixture whose fixes are edited', () => {
  const resultOf = (edit: (fixes: Fix[]) => void) => {
    const d = structuredClone(fixture('bad-site'));
    const check = findCheck(d, FIRST_AUDIT['bad-site']);
    edit(d.fixes.filter((f) => f.site_id === check.site_id));
    return resultView(d, FIRST_AUDIT['bad-site'], {
      map: { nodes: [], positions: {} },
      asFirstSeen: true,
    });
  };
  const setAll = (fixes: Fix[], ai: Value, seo: Value) => {
    for (const f of fixes) {
      f.effect = {
        ...f.effect,
        ai_readability: ai,
        ai_readability_pending_on: ai === null ? ['too_few_crawlers_measured'] : [],
        technical_seo: seo,
        technical_seo_pending_on: seo === null ? ['grade_refused'] : [],
        absorbed_by: null,
      };
    }
  };

  it('the grouped "N more" row: no measurable effect when every member is at or below zero', () => {
    const v = resultOf((fixes) => setAll(fixes, 0, -1));
    expect(v.fixes!.rows.find((r) => r.key === 'rest')!.points).toBe(NME);
  });

  it('the grouped "N more" row: a negative member lowers no sum', () => {
    const seo = (n: number) => fixWith(0, n, 'structure');
    expect(restPoints([seo(2), seo(-50), seo(2)])).toBe('+4 SEO');
    expect(restPoints([seo(0), seo(-1)])).toBe(NME);
    const ai = (n: number) => fixWith(n, 0, 'crawler_access');
    expect(restPoints([ai(3), ai(-5), ai(2)])).toBe('+5 AI');
    const v = resultOf((fixes) => setAll(fixes, 0, 2));
    const rest = v.fixes!.rows.find((r) => r.key === 'rest')!;
    expect(rest.points).toBe(`+${2 * rest.count} SEO`);
  });

  it('the grouped "N more" row: its sums and pages first, the waiting count only when nothing adds up', () => {
    const v = resultOf((fixes) => setAll(fixes, 5, 0));
    const rest = v.fixes!.rows.find((r) => r.key === 'rest')!;
    expect(rest.points).toBe(`+${5 * rest.count} AI`);
    expect(restPoints([fixWith(5, 0, 'crawler_access'), fixWith(0, 2, 'structure')])).toBe(
      '+2 SEO, +5 AI',
    );
    const shell: Fix = {
      ...fixWith(0, 0, 'without_js'),
      type: 'client_rendered_template',
      affected_pages: 4,
      last_state: 'detected',
    };
    expect(restPoints([shell, fixWith(0, 0, 'structure')])).toBe(
      'Makes 4 pages readable without JavaScript',
    );
    expect(restPoints([shell, fixWith(0, 3, 'structure')])).toBe(
      '+3 SEO; Makes 4 pages readable without JavaScript',
    );
    // a sum shows, so a waiting member is not counted
    expect(restPoints([fixWith(0, 5, 'structure'), fixWith(null, 0, 'crawler_access')])).toBe(
      '+5 SEO',
    );
    // nothing adds up: the waiting count
    expect(restPoints([fixWith(null, 0, 'crawler_access'), fixWith(0, 0, 'structure')])).toBe(
      'AI not yet estimated for 1',
    );
    // a fix headed by its pages is never counted as waiting, beside another waiting fix
    const waitingShell: Fix = { ...shell, effect: { ...shell.effect, ai_readability: null } };
    expect(restPoints([waitingShell, fixWith(null, 0, 'crawler_access')])).toBe(
      'Makes 4 pages readable without JavaScript',
    );
  });

  it('the grouped "N more" row: a known Technical SEO sum shows beside unknown ones', () => {
    const mixed = [fixWith(0, 3, 'structure'), fixWith(0, null, 'structure')];
    expect(restPoints(mixed)).toBe('+3 SEO');
    expect(restPoints([fixWith(2, null, 'crawler_access'), fixWith(0, 0, 'structure')])).toBe(
      '+2 AI',
    );
    // every member's unknown: "SEO not estimated" when nothing else adds up
    const unknown = [fixWith(0, null, 'structure'), fixWith(null, null, 'crawler_access')];
    expect(restPoints(unknown)).toBe('SEO not estimated');
    expect(restPoints([fixWith(4, null, 'crawler_access'), fixWith(0, null, 'structure')])).toBe(
      '+4 AI',
    );
    // a known SEO effect of 0 beside one not estimated, nothing adding up and nothing waiting: the row
    // says what the member's own headline says, not "No measurable effect"
    expect(restPoints([fixWith(0, null, 'structure'), fixWith(0, 0, 'structure')])).toBe(
      'SEO not estimated',
    );
  });

  it('keeps the fix order: the rows are in the same order with every effect at or below zero', () => {
    const order = (v: ReturnType<typeof resultOf>) => v.fixes!.rows.map((r) => [r.key, r.count]);
    expect(order(resultOf((fixes) => setAll(fixes, -2, -1)))).toEqual(order(resultOf(() => {})));
  });

  it('the first card: with no measurable effect on the grade from any fix, names none and gives no figure (S-653)', () => {
    const v = resultOf((fixes) => setAll(fixes, 0, -1));
    expect(v.first.kind).toBe('review');
    expect(v.first.title).toBe('No fix moves a grade.');
    expect(v.first.body).not.toMatch(NEVER);
  });
});

describe('a sum of effects is printed as a number to read (F-099)', () => {
  it.each([
    [6.909999999999998, '+6.91'],
    [6.999999999999998, '+7'],
    [0.1 + 0.2, '+0.3'],
    [1.35, '+1.35'],
    [3, '+3'],
    [0.01, '+0.01'],
  ])('%s prints as %s', (n, shown) => {
    expect(formatPoints(n)).toBe(shown);
  });

  it('an effect that rounds to nothing is no effect, never "+0"', () => {
    expect(formatPoints(0.004)).toBeNull();
  });

  it('each printer of a group says the rounded sum', () => {
    const f = (seo: number) => fixWith(null, seo, 'structure');
    const group = [f(0.1), f(0.7)];
    expect(0.1 + 0.7).not.toBe(0.8);
    expect(groupPoints(group)).toContain('+0.8 Technical SEO');
    expect(restPoints(group)).toContain('+0.8 SEO');
  });
});
