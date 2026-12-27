/**
 * The fair-rules switch (issue #595). V2_FAIR_RULES=1, with V2_READABLE_POINT and
 * V2_AI_LETTER_THREE_PARTS both on, creates each new check at the fair-rules grade version (2.4.0): an
 * hreflang cluster costs Technical SEO only for an error-tier condition, schema.org is absent once 95 %
 * of the graded pages were read with no JSON-LD, a file gets no canonical fix, and the render picks put
 * each group before the open fixes and replace failed ones while a Readable floor is unmet
 * (packages/engine/src/v2/build/grade-versions.ts). Without both of the others the switch is read as
 * off. Unset, or any other value, a check is graded exactly as before.
 *
 * Read when a check is requested (`checkGradeVersion`), and not after: a check is rendered and graded
 * at the version it was created at. On for the value `1` only, whitespace ignored, like CRAWL_PAUSED.
 * Vercel applies a change on the next deployment. Not a NEXT_PUBLIC_ variable.
 */
type Env = Readonly<Record<string, string | undefined>>;

export function fairRulesEnabled(env: Env = process.env): boolean {
  return env.V2_FAIR_RULES?.trim() === '1';
}
