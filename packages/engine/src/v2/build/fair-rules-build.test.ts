/**
 * The fair-rules switch through the builder (issue #595): with it off a check is built as before, byte
 * for byte; with it on, only what a rule explains moves, and the first check across the switch starts a
 * new baseline.
 */
import { DeclarationFetchSchema, type CrawlBatchResult } from '@crawlmouse/types/v2';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { recordedBuild } from '../../../fixtures/v2/build/recorded.js';
import { crawlRow, edge, oneBatchBuild } from '../../../fixtures/v2/build/rows.js';
import { OPEN_FIX_MAX_RENDERS, REPLACEMENT_MAX_RENDERS } from '../render/group-sample.js';
import { assemble } from './assemble.js';
import { readBatches } from './batches.js';
import { buildCheck, serialiseBuilt } from './build.js';
import {
  FAIR_RULES_GRADE_VERSION,
  GRADE_VERSIONS,
  READABLE_POINT_AI_LETTER_GRADE_VERSION,
} from './grade-versions.js';
import { renderCandidates, sample } from './plan.js';
import type { BuildInput } from './types.js';

const at = (input: BuildInput, version: string): BuildInput => ({
  ...input,
  check: { ...input.check, grade_version: version },
});
/** Both of the other switches on, without the fair rules and with them. */
const OFF = READABLE_POINT_AI_LETTER_GRADE_VERSION;
const ON = FAIR_RULES_GRADE_VERSION;
const assembledOf = (input: BuildInput) =>
  assemble(input, readBatches(input.batches, input.check, input.lineage.worker_release));

describe('with the switch off', () => {
  it('builds the recorded site byte for byte as the golden file holds it', () => {
    const golden = readFileSync(
      new URL('../../../fixtures/v2/build/expected.json', import.meta.url),
      'utf8',
    );
    expect(serialiseBuilt(buildCheck(recordedBuild()))).toBe(golden);
  });
});

describe('with the switch on', () => {
  it('the recorded site names the version on both grades', () => {
    const built = buildCheck(at(recordedBuild(), ON));
    expect(built.check.grade_version).toBe(ON);
    expect(built.grades.grade_version).toBe(ON);
  });

  /**
   * The recorded site's one hreflang page lacks a return link, an error, as well as an `x-default`; its
   * canonical fault is a page's; and every graded page's content was read. So no rule moves a grade.
   */
  it('no grade, effect or fix of the recorded site moves', () => {
    const before = buildCheck(at(recordedBuild(), OFF));
    const after = buildCheck(at(recordedBuild(), ON));
    for (const k of ['technical_seo', 'ai_readability', 'signals', 'without_js'] as const)
      expect(after.check[k], k).toEqual(before.check[k]);
    expect(after.fixes).toEqual(before.fixes);
    const gap = after.grades.inputs.seo.detections.find(
      (d) => d.type === 'hreflang_gap' && d.state === 'detected',
    )!;
    expect(gap.conditions).toEqual(['hreflang_missing_return', 'hreflang_missing_x_default']);
  });

  it('a page whose only gap is an x-default keeps its fix at no points, and Technical SEO gains 40 / URLs for it', () => {
    const H = 'https://no-default.test';
    const paths = ['', ...Array.from({ length: 7 }, (_, i) => `/guide/part-${i + 1}`)];
    const rows = paths.map((p, i) => ({
      ...crawlRow({ url: `${H}${p}`, outcome: 'fetched', status: 200, links_out: 7 }),
      // the second page names itself and no x-default; the others declare no hreflang
      hreflang: {
        links: i === 1 ? [{ hreflang: 'en', href: `${H}${p}` }] : [],
        complete: true,
      },
    }));
    const links = paths.flatMap((a) =>
      paths.filter((b) => b !== a).map((b) => edge(`${H}${a}`, `${H}${b}`)),
    );
    const input = oneBatchBuild(H, rows, links);
    const before = buildCheck(at(input, OFF));
    const after = buildCheck(at(input, ON));
    // one of 8 URLs stops counting as defective: 40 / 8 = 5 points
    expect(after.check.technical_seo!.score! - before.check.technical_seo!.score!).toBeCloseTo(
      5,
      2,
    );
    const gapOf = (b: typeof before) => b.fixes.filter((f) => f.type === 'hreflang_gap');
    expect(gapOf(before)).toHaveLength(1);
    expect(gapOf(after)).toHaveLength(1);
    expect(gapOf(before)[0]!.effect!.technical_seo).toBe(5);
    expect(gapOf(after)[0]!.effect!.technical_seo).toBe(0);
  });
});

describe('the files the crawl asked for as declarations', () => {
  const H = 'https://shell-canonical.test';
  const PAGES = ['/a', '/b', '/c', '/d'];
  /** Four pages and a declaration path, each served as HTML with the home page as canonical, and linked. */
  function sharedCanonical(state: 'answered' | 'not_requested'): BuildInput {
    const file = '/.well-known/mcp';
    const rows = ['', ...PAGES, file].map((p) => ({
      ...crawlRow({ url: `${H}${p}`, outcome: 'fetched', status: 200, links_out: p ? 1 : 5 }),
      canonical_declared: { href: `${H}/`, url: `${H}/` },
    }));
    const input = oneBatchBuild(
      H,
      rows,
      [...PAGES, file].flatMap((p) => [edge(H, `${H}${p}`), edge(`${H}${p}`, H)]),
    );
    const answered = state === 'answered';
    const declaration = DeclarationFetchSchema.parse({
      origin: H,
      path: file,
      state,
      status: answered ? 200 : null,
      media_type: answered ? 'text/html' : null,
      bytes: answered ? 100 : null,
      bytes_complete: answered ? true : null,
      not_requested: answered ? null : 'budget',
      from_cache: false,
    });
    return {
      ...input,
      batches: (input.batches as CrawlBatchResult[]).map((b) => ({
        ...b,
        declarations: [declaration],
      })),
    };
  }
  const canonicalFixes = (input: BuildInput) =>
    buildCheck(input)
      .grades.inputs.seo.detections.filter(
        (d) => d.type === 'canonical_mismatch' && d.state === 'detected',
      )
      .map((d) => d.key.slice(`canonical:${H}`.length))
      .sort();

  it('are named by the assembled check, those not requested left out', () => {
    expect(assembledOf(sharedCanonical('answered')).declaration_urls).toEqual([
      `${H}/.well-known/mcp`,
    ]);
    expect(assembledOf(sharedCanonical('not_requested')).declaration_urls).toEqual([]);
  });

  it('get no canonical fix, and the four pages’ packets ask for the template', () => {
    expect(canonicalFixes(at(sharedCanonical('answered'), OFF))).toContain('/.well-known/mcp');
    expect(canonicalFixes(at(sharedCanonical('answered'), ON))).toEqual(PAGES);
    const fixes = buildCheck(at(sharedCanonical('answered'), ON)).fixes.filter(
      (f) => f.type === 'canonical_mismatch',
    );
    expect(fixes).toHaveLength(4);
    for (const f of fixes)
      expect(JSON.stringify(f.packet)).toContain(
        "Set each page's canonical to its own URL in the template.",
      );
  });
});

describe('the render plan', () => {
  it('caps the open-fix picks and allows replacements only with the Readable-point switch and the fair rules', () => {
    const a = assembledOf(recordedBuild());
    const s = sample(a);
    const plan = (options: Parameters<typeof renderCandidates>[4]) =>
      renderCandidates(a, [...s.stage1, ...s.stage2], [], new Map(), options);
    const { maxOpenFixRenders, maxReplacementRenders, ...rest } = plan({
      readablePoint: true,
      fairRules: true,
    });
    expect(maxOpenFixRenders).toBe(OPEN_FIX_MAX_RENDERS);
    expect(maxReplacementRenders).toBe(REPLACEMENT_MAX_RENDERS);
    expect(rest).toEqual(plan({ readablePoint: true }));
    expect(plan({ fairRules: true })).toEqual(plan({}));
  });
});

describe('monitoring across the switch', () => {
  const EARLIER = 'b0000000-0000-4000-8000-0000000000c0';
  /** The recorded check at `to`, after the same site checked a day earlier at `from`. */
  function second(from: string, to: string) {
    const earlier = buildCheck(at(recordedBuild(), from));
    const base = recordedBuild();
    return buildCheck({
      ...base,
      check: { ...base.check, previous_check_id: EARLIER, grade_version: to },
      previous: {
        ...earlier.diff_inputs,
        check: {
          ...earlier.check,
          id: EARLIER,
          queued_at: '2026-11-04T02:29:58Z',
          started_at: '2026-11-04T02:30:00Z',
          finished_at: '2026-11-04T02:41:00Z',
          tested_at: '2026-11-04T02:40:00Z',
        },
      },
    });
  }

  it.each(GRADE_VERSIONS.filter((v) => v !== ON))(
    'from %s to the fair-rules version writes one baseline row and nothing else',
    (from) => {
      const { changes } = second(from, ON);
      expect(changes).toHaveLength(1);
      expect(changes[0]).toMatchObject({
        kind: 'baseline',
        grade_deltas: [],
        summary: `New baseline: grading changed from ${from} to ${ON}; earlier results are not compared.`,
      });
    },
  );

  it('writes no baseline row between two checks at the fair-rules version', () => {
    expect(second(ON, ON).changes.filter((c) => c.kind === 'baseline')).toEqual([]);
  });
});
