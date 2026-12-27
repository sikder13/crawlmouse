/**
 * The v2 public report's snapshot (CC-29 D6): what `/r/<slug>` shows of a finished check, built once
 * at mint and stored in `public_reports.report_snapshot`. The page renders from it alone, so a report
 * says what the check said on the day it was shared, whatever happens to the account afterwards
 * (OPERATING-RULES §5, minted public-report immutability).
 *
 * This module is the stored shape and its guard, light enough for v1's report code to import; the
 * builder is `build-snapshot.ts`.
 */
import { z } from 'zod';

const Text = z.string().min(1);
const Timestamp = z.iso.datetime();

const GradeSnapshotSchema = z.strictObject({
  label: Text,
  letter: Text.nullable(),
  score: z.number().min(0).max(100).nullable(),
  withheld: z.boolean(),
  summary: Text,
  /**
   * The letter is an estimate, which the page tags. Absent for a grade the check gave, and from
   * every snapshot minted before estimates were shown (issue #594): the field only widens the rule.
   */
  estimated: z.literal(true).optional(),
});

const CrawlerSnapshotSchema = z.strictObject({
  ua: Text,
  group: Text,
  scored: z.boolean(),
  verdict: Text,
  /** The status that decided the verdict, "robots.txt", "not measured", or "no standard status". */
  status: Text,
  /** "31%", or "not measured". */
  text: Text,
  /** What the engine found in the way, in words; null when nothing was. */
  cause: Text.nullable(),
});

const FixSnapshotSchema = z.strictObject({
  title: Text,
  /** "158 pages" for a fix to a whole template whose title does not count them; else null. */
  scope: Text.nullable(),
  /**
   * The estimated effect, as the overview prints it ("+4 SEO"). Empty for a fix the table gives no
   * figure: an AI-section fix whose AI effect waits on an unmeasured part (`effectHeadline`'s `none`,
   * a content fix while the content checks are not in the score). Refusing it made every such mint
   * fail (note 083). The rule only widens, so a snapshot that parsed before still parses.
   */
  points: z.string(),
  /**
   * The fix's effort as its page states it ("about 10 minutes", "one template, one deploy"); null
   * for a fix that records none. Absent from a snapshot minted before it was kept (2026-12-09), which
   * still parses: the field only widens the rule.
   */
  effort: Text.nullable().optional(),
});

const CoverageFactsSchema = z.strictObject({
  tested: z.number().int().min(0),
  total: z.number().int().min(0),
  groups: z.number().int().min(0),
});

const ShareFactsSchema = z.strictObject({
  /** The S-12 verdict sentence: the most important confirmed finding, or that nothing material is wrong. */
  verdict: Text,
  /** "confirmed", "likely" or "inconclusive": the confidence the verdict rests on. */
  confidence: z.enum(['confirmed', 'likely', 'inconclusive']),
  /** Null when the check's coverage counts could not be drawn as the coverage line. */
  coverage: CoverageFactsSchema.nullable(),
  /** One entry per `topFixes` entry, in the same order. */
  findings: z
    .array(
      z.strictObject({
        confidence: z.enum(['confirmed', 'likely', 'inconclusive']),
        /** S-10's client summary: plain words a client can read as they stand. */
        summary: Text,
      }),
    )
    .max(3),
});

export const PublicSnapshotV2Schema = z.strictObject({
  version: z.literal(2),
  host: Text,
  checkedAt: Timestamp,
  mintedAt: Timestamp,
  /** One sentence per way crawlers were kept out, then the template sentence; built from the data. */
  headline: Text,
  /** Technical SEO, then AI readability, as the overview shows them. */
  grades: z.tuple([GradeSnapshotSchema, GradeSnapshotSchema]),
  pagesCrawled: z.number().int().min(0),
  /** Every live fix the check found. */
  fixCount: z.number().int().min(0),
  crawlers: z.array(CrawlerSnapshotSchema),
  /**
   * The share of the site's text readable without JavaScript, 0 to 1, for the line under a crawler
   * table whose rows hold no share. Absent when it was not measured, and from a snapshot minted
   * before it was kept (issue #594), whose page leaves the line out.
   */
  textShare: z.number().min(0).max(1).optional(),
  /** The fixes Free opens, largest effect first: titles and effects only. */
  topFixes: z.array(FixSnapshotSchema).max(3),
  /**
   * S-13: the decision facts the share report shows (verdict confidence, coverage, and each top
   * fix's confidence and client summary). Absent from snapshots minted before S-13, which still
   * parse: the field only widens the rule, and the page then says "not measured" where a fact is
   * missing rather than inventing it.
   */
  share: ShareFactsSchema.optional(),
});

export type PublicSnapshotV2 = z.infer<typeof PublicSnapshotV2Schema>;

/** Whether a stored snapshot is a v2 one; v1's snapshots carry no `version` of 2. */
export function isV2Snapshot(stored: unknown): stored is PublicSnapshotV2 {
  return PublicSnapshotV2Schema.safeParse(stored).success;
}
