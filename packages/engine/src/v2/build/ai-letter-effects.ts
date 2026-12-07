/**
 * The fix effects at the AI-letter grade versions (CTO notes 058 and 061): grade/effects.ts's
 * order-and-sum rule, with the AI grade computed by a scorer the caller gives. With grade/index.ts
 * `aiFrom` it gives exactly what `effectsOf` gives (ai-letter-effects.test.ts holds the two equal on
 * every example site the grade guard pins); with ai-letter.ts `aiLetterFrom`, an AI effect is the
 * change in the letter from Access, Readable and Signals. A content fix still cannot move a score
 * while its check does not count (CONTENT_CHECKS `scored`), so its AI effect waits on
 * `check_not_scored`.
 *
 * Why a second copy of the rule: grade/effects.ts is one of the files the grades are computed from,
 * and the grade guard (grade/expected.json) digests each of them, so it is not changed to take a
 * scorer. The counterfactuals themselves (`applyFix`), the shell-only rank and the counted checks are
 * effects.ts's own, imported; what is restated here is the ranking, the chain and the absorbed search,
 * below, line for line.
 */
import type { AiReadability, ContentCheck, Effect, WithheldReason } from '@crawlmouse/types/v2';
import type { AccessDetection } from '../access/types.js';
import { subjectOfKey } from '../detectors/fingerprint.js';
import type { RenderedRecord } from '../detectors/js-only-navigation.js';
import type { Detection } from '../detectors/types.js';
import type { DetectorOutcome } from '../diff/types.js';
import { crawlerShare } from '../grade/access.js';
import {
  applyKept,
  COUNTED,
  regradesOnce,
  shellOnly,
  type Effects,
  type FixRecord,
  type Regrades,
} from '../grade/effects.js';
import type { AiInputs, Grades } from '../grade/index.js';
import { round } from '../grade/numbers.js';
import { seoParts, type TechnicalSeoInput } from '../grade/technical-seo.js';

/** The AI grade from its inputs: `aiFrom` for four parts, `aiLetterFrom` for three. */
export type AiScorer = (ai: AiInputs) => AiReadability;

interface Inputs {
  seo: TechnicalSeoInput;
  ai: AiInputs;
}

interface Scores {
  /** The Technical SEO score; null when the grade is refused. */
  seo: number | null;
  ai: AiReadability;
}

/**
 * The records detectorOutcomes (grade/outcomes.ts) turns into outcomes, in its order: structure, the
 * access records that open a fix or are not detected, content, rendered.
 */
export function fixRecordsOf(
  grades: Pick<Grades, 'content_detections'>,
  access: readonly AccessDetection[],
  structure: readonly Detection[],
  rendered: readonly RenderedRecord[],
): FixRecord[] {
  return [
    ...structure.map((record) => ({ family: 'structure' as const, record })),
    ...access
      .filter((r) => r.state !== 'detected' || r.opens_fix)
      .map((record) => ({ family: 'access' as const, record })),
    ...grades.content_detections.map((record) => ({ family: 'content' as const, record })),
    ...rendered.map((record) => ({ family: 'rendered' as const, record })),
  ];
}

/** A fix that can move a grade: any but a content fix on a check Quotable does not count. */
const counts = (f: FixRecord, counted: ReadonlySet<ContentCheck>) =>
  f.family !== 'content' || counted.has(f.record.check);

/** Both grades' points, an effect not estimated counting 0. */
const sizeOf = (e: Effect) => (e.technical_seo ?? 0) + (e.ai_readability ?? 0);

const fingerprintOf = (f: FixRecord) => f.record.fingerprint;

/** What a fix names: its pages, its crawler or its template. */
function names(f: FixRecord): Set<string> {
  if (f.family === 'access') return new Set([`crawler:${f.record.crawler}`]);
  if (f.family === 'content' || f.family === 'rendered') {
    return new Set([`template:${f.record.template_key}`]);
  }
  return new Set([subjectOfKey(f.record.key), ...f.record.affected_urls]);
}

/** Two fixes name a page, crawler or template in common. */
function touches(f: FixRecord, g: FixRecord): boolean {
  const theirs = names(g);
  return [...names(f)].some((n) => theirs.has(n));
}

/**
 * Each fix's effect, its rank and the fix that absorbed it, and the overview, as grade/effects.ts
 * `effectsOf` computes them, with the AI grade from `scorer`.
 */
export function effectsWith(
  inputs: Inputs,
  fixes: readonly FixRecord[],
  scorer: AiScorer,
  counted: ReadonlySet<ContentCheck> = COUNTED,
  regrades: Regrades = regradesOnce(),
): Effects {
  const scoresOf = (i: Inputs): Scores => {
    const { refusal, formula } = seoParts(i.seo, regrades.structureFor);
    return { seo: refusal.refused ? null : formula, ai: scorer(i.ai) };
  };
  const base = scoresOf(inputs);
  const apply = (i: Inputs, f: FixRecord) => applyKept(regrades, i, f, counted);

  const aiChange = (
    a: Scores,
    b: Scores,
    fs: readonly FixRecord[],
    before: Inputs,
  ): { points: number } | { waits: WithheldReason[] } => {
    const waits = new Set<WithheldReason>();
    if (!fs.every((f) => counts(f, counted))) waits.add('check_not_scored');
    const unmeasured = fs.some(
      (f) =>
        f.family === 'access' &&
        before.ai.crawlers.some(
          (c) => c.ua === f.record.crawler && crawlerShare(c).standing !== 'measured',
        ),
    );
    if (unmeasured) waits.add('crawler_too_few_pages');
    for (const s of [base, a, b]) for (const r of s.ai.withheld_reasons) waits.add(r);
    if (waits.size > 0 || a.ai.withheld || b.ai.withheld) return { waits: [...waits] };
    return { points: b.ai.total - a.ai.total };
  };

  const effect = (a: Scores, b: Scores, fs: readonly FixRecord[], before: Inputs): Effect => {
    const ai = aiChange(a, b, fs, before);
    const refused = base.seo === null || a.seo === null || b.seo === null;
    return {
      technical_seo: refused ? null : round(b.seo! - a.seo!),
      technical_seo_pending_on: refused ? ['grade_refused'] : [],
      ai_readability: 'points' in ai ? round(ai.points) : null,
      ai_readability_pending_on: 'waits' in ai ? ai.waits : [],
      absorbed_by: null,
      estimate: true,
    };
  };

  const alone = fixes.map((f) => {
    const after = scoresOf(apply(inputs, f));
    const e = effect(base, after, [f], inputs);
    const stated = e.ai_readability !== null;
    return { f, stated, size: sizeOf(e) };
  });
  alone.sort(
    (x, y) =>
      Number(shellOnly(y.f)) - Number(shellOnly(x.f)) ||
      Number(y.stated) - Number(x.stated) ||
      y.size - x.size ||
      (fingerprintOf(x.f) < fingerprintOf(y.f) ? -1 : 1),
  );
  // states[k] and scores[k]: the inputs and scores with the first k fixes applied
  const states: Inputs[] = [inputs];
  const scores: Scores[] = [base];
  const effects: Effect[] = [];
  alone.forEach(({ f }, i) => {
    states.push(apply(states[i]!, f));
    scores.push(scoresOf(states[i + 1]!));
    effects.push(effect(scores[i]!, scores[i + 1]!, [f], states[i]!));
  });
  const byFix: Effects['byFix'] = new Map();
  alone.forEach(({ f, size }, i) => {
    let absorbed_by: string | null = null;
    if (size > 0 && sizeOf(effects[i]!) <= 0) {
      const at = (k: number) =>
        sizeOf(effect(scores[k]!, scoresOf(apply(states[k]!, f)), [f], states[k]!));
      for (let j = 0; j < i; j++) {
        const g = alone[j]!.f;
        if (!touches(f, g)) continue;
        if (at(j) <= 0) break;
        if (at(j + 1) <= 0) {
          absorbed_by = fingerprintOf(g);
          break;
        }
      }
    }
    byFix.set(fingerprintOf(f), { effect: effects[i]!, rank: i + 1, absorbed_by });
  });
  return {
    byFix,
    overview: effect(
      base,
      scores.at(-1)!,
      fixes.filter((f) => counts(f, counted)),
      inputs,
    ),
  };
}

/**
 * `outcomes` (detectorOutcomes over `records`) with each detected fix's effect, rank and absorbing
 * fix recomputed over `scorer`. Nothing else in a draft depends on the effects (outcomes.ts `draft`).
 */
export function withEffects(
  outcomes: readonly DetectorOutcome[],
  records: readonly FixRecord[],
  inputs: Inputs,
  scorer: AiScorer,
  regrades: Regrades = regradesOnce(),
): DetectorOutcome[] {
  const fixes = records.filter((f) => f.record.state === 'detected');
  const { byFix } = effectsWith(inputs, fixes, scorer, COUNTED, regrades);
  return outcomes.map((o) => {
    if (o.state !== 'detected') return o;
    const { effect, rank, absorbed_by } = byFix.get(o.fingerprint)!;
    return { ...o, fix: { ...o.fix, effect, rank, absorbed_by_fingerprint: absorbed_by } };
  });
}
