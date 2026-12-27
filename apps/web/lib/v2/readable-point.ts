/**
 * The Readable-point switch (CTO note 058, readable-design.md §2). V2_READABLE_POINT=1 creates each new
 * check at the engine's READABLE_POINT_GRADE_VERSION (2.1.0): its render step picks one page per
 * Readable group from every graded page of the finished crawl, and its build gives Readable as a point
 * over the groups, withheld as a range below the floor. Unset, or any other value, a check is created
 * at GRADE_VERSION (2.0.0) and graded exactly as before.
 *
 * Read when a check is requested (request.ts). The render and build steps read the check's own version
 * (steps/finish.ts), so a check is rendered and graded at the version it was created at, whatever the
 * switch says by then; a version the engine does not build is refused. On for the value `1` only, whitespace ignored, like CRAWL_PAUSED. Vercel applies a
 * change on the next deployment. Not a NEXT_PUBLIC_ variable.
 */
import { gradeVersionOf } from '@crawlmouse/engine/v2/pipeline';
import { aiLetterEnabled } from './ai-letter';
import { fairRulesEnabled } from './fair-rules';

type Env = Readonly<Record<string, string | undefined>>;

export function readablePointEnabled(env: Env = process.env): boolean {
  return env.V2_READABLE_POINT?.trim() === '1';
}

/**
 * The grade version a check created now is graded at: what `GRADE_VERSION` reads under this switch and
 * the AI-letter and fair-rules ones (ai-letter.ts, fair-rules.ts), one version per valid setting of the
 * three.
 */
export const checkGradeVersion = (env: Env = process.env): string =>
  gradeVersionOf({
    readablePoint: readablePointEnabled(env),
    aiLetter: aiLetterEnabled(env),
    fairRules: fairRulesEnabled(env),
  });
