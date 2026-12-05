/**
 * The AI-letter switch through the builder (CTO notes 058 and 061): a check at a version without it is
 * built exactly as before; one at an AI-letter version moves the AI letter, its record and the fix
 * effects and ranks over it, and nothing else a check stores. Totals are checked against figures worked
 * by hand from the components, and every example site's against (A + R + S) × 100/80 of the four-part
 * grade's own components.
 */
import { describe, expect, it } from 'vitest';
import { recordedBuild } from '../../../fixtures/v2/build/recorded.js';
import {
  EMPTY_SHELL_REPLIES,
  emptyShellBuild,
} from '../../../fixtures/v2/build/empty-shell-site.js';
import { JS_NAV_REPLIES, jsNavBuild } from '../../../fixtures/v2/build/js-nav-site.js';
import { shellBuild } from '../../../fixtures/v2/build/shell-site.js';
import { guardInputs } from '../../../fixtures/v2/grade/guard.js';
import { scoreToLetter } from '../../grade.js';
import { aiFrom, gradeCheck } from '../grade/index.js';
import { round } from '../grade/numbers.js';
import { GRADE_VERSION } from '../grade/weights.js';
import { fakeClient, memoryDailyBudget, type ReplyFixture } from '../render/fakes.js';
import { renderCheck } from '../render/run.js';
import { aiLetterFrom } from './ai-letter.js';
import { assemble } from './assemble.js';
import { readBatches } from './batches.js';
import { buildCheck, serialiseBuilt } from './build.js';
import {
  AI_LETTER_GRADE_VERSION,
  READABLE_POINT_AI_LETTER_GRADE_VERSION,
  READABLE_POINT_GRADE_VERSION,
} from './grade-versions.js';
import { renderCandidates, sample } from './plan.js';
import type { BuildInput } from './types.js';

const at = (input: BuildInput, version: string): BuildInput => ({
  ...input,
  check: { ...input.check, grade_version: version },
});
const json = (input: BuildInput) => JSON.parse(serialiseBuilt(buildCheck(input))) as unknown;

/** Every path at which `b` differs from `a`, array indices written `[]`. */
function changedPaths(a: unknown, b: unknown, path = ''): string[] {
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  if (a !== null && b !== null && typeof a === 'object' && typeof b === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    const step = (k: string) => (Array.isArray(a) ? `${path}[]` : `${path}.${k}`);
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
  return [path];
}

async function rendered(input: BuildInput, replies: ReplyFixture[], readablePoint: boolean) {
  const a = assemble(input, readBatches(input.batches, input.check, input.lineage.worker_release));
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
  return { ...input, render };
}

describe('the builder at the AI-letter grade versions', () => {
  it('refuses a version it does not grade, naming the four it does', () => {
    expect(() => buildCheck(at(recordedBuild(), '9.9.9'))).toThrow(
      'buildCheck: the check asks for grade 9.9.9; this engine grades 2.0.0 or 2.1.0 or 2.2.0 or 2.3.0',
    );
  });

  it('gives the recorded site the letter worked by hand, and its version', () => {
    // Access 37.2 + Readable 30 + Signals 10 = 77.2 of 80; × 100/80 = 96.5, an A.
    for (const v of [AI_LETTER_GRADE_VERSION, READABLE_POINT_AI_LETTER_GRADE_VERSION]) {
      const built = buildCheck(at(recordedBuild(), v));
      expect(built.check.grade_version).toBe(v);
      expect(built.check.ai_readability).toMatchObject({
        withheld: false,
        withheld_reasons: [],
        total: 96.5,
        grade: 'A',
        total_from: { access: 40, readable: 30, signals: 10 },
      });
      expect(built.grades.ai_readability).toEqual(built.check.ai_readability);
    }
    expect(buildCheck(recordedBuild()).check.ai_readability).toMatchObject({
      withheld: true,
      withheld_reasons: ['quotable_unmeasured'],
    });
  });

  it('states each Access, Readable and Signals fix’s AI effect, and keeps the content fixes waiting', () => {
    const built = buildCheck(at(recordedBuild(), AI_LETTER_GRADE_VERSION));
    const content = built.fixes.filter((f) => f.section === 'content');
    const other = built.fixes.filter((f) => f.section !== 'content');
    expect(content.length).toBeGreaterThan(0);
    expect(other.length).toBeGreaterThan(0);
    for (const f of content)
      expect(f.effect).toMatchObject({
        ai_readability: null,
        ai_readability_pending_on: ['check_not_scored'],
      });
    for (const f of other) {
      expect(f.effect.ai_readability, f.type).not.toBeNull();
      expect(f.effect.ai_readability_pending_on, f.type).toEqual([]);
    }
    // A fix whose AI effect is stated ranks above one whose effect waits, whatever their sizes: a
    // stated structure fix here is estimated below 0, under the content fixes' 0.
    expect(Math.max(...other.map((f) => f.rank!))).toBeLessThan(
      Math.min(...content.map((f) => f.rank!)),
    );
    expect(other.some((f) => (f.effect.technical_seo ?? 0) + f.effect.ai_readability! < 0)).toBe(
      true,
    );
  });
});

describe('every example site’s letter is (A + R + S) × 100/80 of its own components', () => {
  it.each(Object.keys(guardInputs()))('%s', (name) => {
    const { input } = guardInputs()[name]!;
    const g = gradeCheck(input);
    const four = aiFrom(g.inputs.ai).components;
    const three = aiLetterFrom(g.inputs.ai);
    const parts = [four.access.score, four.readable.score, four.signals.score];
    if (parts.some((p) => p === null)) {
      expect(three.withheld).toBe(true);
      return;
    }
    const total = round(((parts as number[]).reduce((n, x) => n + x, 0) * 100) / 80);
    expect(three).toMatchObject({ withheld: false, total, grade: scoreToLetter(total) });
  });

  it('two of them by hand: 40 + 30 + 5 is 93.75, an A; 25 + 30 + 5 is 75, a B', () => {
    const ai = (name: string) => aiLetterFrom(gradeCheck(guardInputs()[name]!.input).inputs.ai);
    expect(
      ai('blog: no post names its author, 6 of 13 lack a page description, no question headings'),
    ).toMatchObject({ total: 93.75, grade: 'A' });
    expect(
      ai('blog: a crawler blocked, one served thin, 8 openings without an answer, 2 orphans'),
    ).toMatchObject({ total: 75, grade: 'B' });
  });
});

/** What only the version itself moves. */
const VERSION = ['.check.grade_version', '.grades.grade_version'];
/**
 * What the letter moves on a site whose Access, Readable and Signals are scored: the letter itself
 * (`quotable_unmeasured` leaves the reasons), its record of what the total is from, and the grading
 * summary's log of it. The fixes' AI effects and ranks move with it (each case lists them).
 */
const LETTER_GIVEN = [
  '.check.ai_readability.withheld',
  '.check.ai_readability.withheld_reasons[]',
  '.check.ai_readability.total',
  '.check.ai_readability.grade',
  '.check.ai_readability.total_from',
  '.grades.ai_readability.withheld',
  '.grades.ai_readability.withheld_reasons[]',
  '.grades.ai_readability.total',
  '.grades.ai_readability.grade',
  '.grades.ai_readability.total_from',
  '.summaries[].ai_readability',
  '.summaries[].ai_readability_withheld',
];
/**
 * The fixes' AI effects become stated (content fixes' wait on `check_not_scored` alone), so the order
 * of the stated fixes moves: rank moves, and a fix's number, given when it is opened, does not.
 */
const EFFECTS_STATED = [
  '.fixes[].effect.ai_readability',
  '.fixes[].effect.ai_readability_pending_on[]',
  '.fixes[].rank',
];
/**
 * On a letter withheld either way, `quotable_unmeasured` leaves the reasons, and the reasons each
 * fix's AI effect waits on (each case lists that).
 */
const LETTER_WITHHELD = [
  '.check.ai_readability.withheld_reasons[]',
  '.check.ai_readability.total_from',
  '.grades.ai_readability.withheld_reasons[]',
  '.grades.ai_readability.total_from',
];

describe('off is today, on moves the AI letter and the fix effects only', () => {
  const cases: [string, () => Promise<[BuildInput, BuildInput]>, string[]][] = [
    [
      'the recorded built site, at 2.0.0 and 2.2.0',
      async () => [recordedBuild(), at(recordedBuild(), AI_LETTER_GRADE_VERSION)],
      [...VERSION, ...LETTER_GIVEN, ...EFFECTS_STATED],
    ],
    [
      'the recorded built site, at 2.1.0 and 2.3.0 (Readable as a point either way)',
      async () => [
        at(recordedBuild(), READABLE_POINT_GRADE_VERSION),
        at(recordedBuild(), READABLE_POINT_AI_LETTER_GRADE_VERSION),
      ],
      [...VERSION, ...LETTER_GIVEN, ...EFFECTS_STATED],
    ],
    [
      'the JS-navigation site, rendered, its letter withheld either way',
      async () => {
        const r = await rendered(jsNavBuild(), JS_NAV_REPLIES, false);
        return [r, at(r, AI_LETTER_GRADE_VERSION)];
      },
      [...VERSION, ...LETTER_WITHHELD, '.fixes[].effect.ai_readability_pending_on[]'],
    ],
    [
      'the empty-shell site, rendered, its letter withheld either way',
      async () => {
        const r = await rendered(emptyShellBuild(), EMPTY_SHELL_REPLIES, false);
        return [r, at(r, AI_LETTER_GRADE_VERSION)];
      },
      [...VERSION, ...LETTER_WITHHELD, '.fixes[].effect.ai_readability_pending_on[]'],
    ],
    [
      'the shell site (nothing rendered)',
      async () => {
        const s = shellBuild({ clientRendered: true, shell: 'SHELL_WITH_TEXT' });
        return [s, at(s, AI_LETTER_GRADE_VERSION)];
      },
      [...VERSION, ...LETTER_WITHHELD],
    ],
  ];

  it.each(cases)('%s', async (_name, inputs, moved) => {
    const [off, on] = await inputs();
    expect(changedPaths(json(off), json(on)).sort()).toEqual([...moved].sort());
    const [a, b] = [buildCheck(off).check, buildCheck(on).check];
    for (const k of [
      'technical_seo',
      'crawlers',
      'signals',
      'content',
      'coverage',
      'structure',
      'without_js',
    ] as const)
      expect(b[k], k).toEqual(a[k]);
    expect(b.ai_readability!.components).toEqual(a.ai_readability!.components);
  });

  it('off builds the recorded site byte for byte as the golden file holds it', async () => {
    const { readFileSync } = await import('node:fs');
    const golden = readFileSync(
      new URL('../../../fixtures/v2/build/expected.json', import.meta.url),
      'utf8',
    );
    expect(serialiseBuilt(buildCheck(at(recordedBuild(), GRADE_VERSION)))).toBe(golden);
  });
});

describe('monitoring across the switch: the first check at an AI-letter version is a version boundary', () => {
  const EARLIER = 'b0000000-0000-4000-8000-0000000000c0';
  function second(before: string, after: string) {
    const earlier = buildCheck(at(recordedBuild(), before));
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
    return buildCheck({
      ...base,
      check: { ...base.check, previous_check_id: EARLIER, grade_version: after },
      previous,
    });
  }

  it.each([
    [GRADE_VERSION, AI_LETTER_GRADE_VERSION],
    [READABLE_POINT_GRADE_VERSION, READABLE_POINT_AI_LETTER_GRADE_VERSION],
    [AI_LETTER_GRADE_VERSION, GRADE_VERSION],
  ])(
    'from %s to %s: one baseline row naming both versions, and no grade, crawler or fix row',
    (before, after) => {
      const built = second(before, after);
      expect(built.changes).toHaveLength(1);
      expect(built.changes[0]).toMatchObject({
        kind: 'baseline',
        subject: 'grade',
        grade_deltas: [],
        summary: `New baseline: grading changed from ${before} to ${after}; earlier results are not compared.`,
      });
    },
  );

  it('writes no baseline row between two checks at the same AI-letter version', () => {
    const built = second(AI_LETTER_GRADE_VERSION, AI_LETTER_GRADE_VERSION);
    expect(built.changes.filter((c) => c.kind === 'baseline')).toEqual([]);
  });
});
