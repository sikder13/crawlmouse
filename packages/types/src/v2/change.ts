/** Change: something a check found different from the check before it, and who was told. */
import { z } from 'zod';
import {
  CountSchema,
  crawledText,
  HostSchema,
  IdSchema,
  ScoreSchema,
  SlackChannelSchema,
  TimestampSchema,
} from './common.js';
import {
  ChangeKindSchema,
  ChangeSubjectSchema,
  ChannelSchema,
  EvidenceClassSchema,
  GradeLetterSchema,
  GradeNameSchema,
  SeveritySchema,
} from './enums.js';
import { rules } from './rules.js';

export const ChangeSchema = z
  .strictObject({
    id: IdSchema,
    site_id: IdSchema,
    /** The check that found it. Null when a monitoring look did, which `look_id` names (issue #641). */
    check_id: IdSchema.nullable(),
    previous_check_id: IdSchema.nullable(),
    detected_at: TimestampSchema,
    kind: ChangeKindSchema,
    /** For alerts; null on a `changed` or `baseline` row, which ARCH-2 does not grade. */
    severity: SeveritySchema.nullable(),
    subject: ChangeSubjectSchema,
    summary: z.string().min(1),
    /** Where on the site: "robots.txt", "/collections/*". */
    where: z.string().min(1),
    pages_affected: CountSchema,
    ua: z.string().min(1).nullable(),
    grade_deltas: z.array(
      z.strictObject({
        grade: GradeNameSchema,
        from_score: ScoreSchema,
        to_score: ScoreSchema,
        from_grade: GradeLetterSchema,
        to_grade: GradeLetterSchema,
      }),
    ),
    /** "Cause we found". */
    cause: z
      .strictObject({
        text: z.string().min(1),
        changed_at: TimestampSchema.nullable(),
        /** The lines of robots.txt (or another file) that changed, quoted from the site, so bounded. */
        diff: z
          .strictObject({
            removed: z.array(crawledText(500)).max(50),
            added: z.array(crawledText(500)).max(50),
          })
          .nullable(),
      })
      .nullable(),
    /** The fix this change opened or resolved. */
    fix_id: IdSchema.nullable(),
    notified: z
      .strictObject({
        channels: z.array(ChannelSchema).min(1),
        slack_channel: SlackChannelSchema.nullable(),
        sent_at: TimestampSchema,
      })
      .nullable(),
    // Added in S-631: absent on every row stored before then. A monitoring look's row is written with
    // `source`, `evidence`, `before`, `after` and `look_id` (issue #641).
    /** What found the change. */
    source: z.string().min(1).nullable().optional(),
    /** The host the change is about. */
    about_host: HostSchema.nullable().optional(),
    /** What the change rests on: the kind of evidence, and the file, page or template it was read from. */
    evidence: z
      .strictObject({ class: EvidenceClassSchema, pointer: crawledText(500, 1) })
      .nullable()
      .optional(),
    /** The lines that differ, as they were and as they are now, quoted from the site, so bounded. */
    before: z.array(crawledText(500)).max(50).nullable().optional(),
    after: z.array(crawledText(500)).max(50).nullable().optional(),
    incident_id: IdSchema.nullable().optional(),
    look_id: IdSchema.nullable().optional(),
  })
  .check(
    rules((c, rule) => {
      const told = c.kind === 'opened' || c.kind === 'resolved';
      rule.exactlyWhen('change_severity', told, c.severity !== null);
      if (c.kind === 'resolved' && c.severity !== null && c.severity !== 'info') {
        rule.fail('change_resolved_info');
      }
      if (
        c.kind === 'baseline' &&
        (c.subject !== 'grade' || (c.grade_deltas ?? []).length > 0 || c.fix_id !== null)
      ) {
        rule.fail('change_baseline');
      }
    }),
  );

/**
 * A change row. The engine writes `check_id` as a string and reads its own rows back through the
 * schema, where it may be null; `any` is what types both while no writer leaves it null (S-631). A
 * dataset's rows (`FixtureDataset['changes']`) are typed as the schema is.
 */
export type Change = Omit<z.infer<typeof ChangeSchema>, 'check_id'> & {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  check_id: any;
};
