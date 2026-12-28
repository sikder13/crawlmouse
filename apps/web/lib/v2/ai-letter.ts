/**
 * The AI-letter switch (letter-options.md (b), CTO notes 058 and 061). V2_AI_LETTER_THREE_PARTS=1
 * creates each new check at an AI-letter grade version: its AI letter is from Access, Readable and
 * Signals, scaled to 100, and the content checks are shown and not yet in the score
 * (packages/engine/src/v2/build/ai-letter.ts). Unset, or any other value, the letter is graded exactly
 * as before. With V2_READABLE_POINT on as well, the check is graded under both (`checkGradeVersion`).
 *
 * This switch decides how the letter is computed; whether the letter is shown at all is the `ai_letter`
 * feature's (lib/feature-switch.ts, V2_HIDE_FEATURES). Read where the grade version is read: when a
 * check is requested, and not when it is built (readable-point.ts). On for the value `1` only, whitespace ignored, like
 * CRAWL_PAUSED. Vercel applies a change on the next deployment. Not a NEXT_PUBLIC_ variable.
 */
type Env = Readonly<Record<string, string | undefined>>;

export function aiLetterEnabled(env: Env = process.env): boolean {
  return env.V2_AI_LETTER_THREE_PARTS?.trim() === '1';
}
