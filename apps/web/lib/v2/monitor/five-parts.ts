/**
 * What an incident message says, in five parts (S-645). Pure, and called by nothing yet.
 *
 * The object holds the five keys of `FIVE_PARTS` and no other: a missing key, an empty part or any
 * other key is refused, so a message written under older key names fails. How the change was seen is
 * not a sixth part. It is read from `changes.source` when the message is shown (`howSeen`).
 */
import { toPersistableText } from '@crawlmouse/engine';
import { crawledText, type Change } from '@crawlmouse/types/v2';
import { z } from 'zod';

/** The parts, in the order a message shows them. */
export const FIVE_PARTS = [
  'what_changed',
  'where',
  'likely_cause',
  'next_step',
  'what_tested',
] as const;
export type FivePart = (typeof FIVE_PARTS)[number];

/** The most one part holds, in UTF-8 bytes. A part can quote the site, so it is cut to fit. */
export const PART_MAX_BYTES = 1000;

const part = () => crawledText(PART_MAX_BYTES, 1);

export const FivePartsSchema = z.strictObject({
  what_changed: part(),
  where: part(),
  likely_cause: part(),
  next_step: part(),
  what_tested: part(),
} satisfies Record<FivePart, unknown>);
export type FiveParts = z.infer<typeof FivePartsSchema>;

/** Each part trimmed and cut to `PART_MAX_BYTES`, then checked. Throws on any other shape. */
export function buildFiveParts(input: Readonly<Record<FivePart, string>>): FiveParts {
  return FivePartsSchema.parse(
    Object.fromEntries(
      Object.entries(input).map(([key, value]) => [
        key,
        typeof value === 'string' ? toPersistableText(value.trim(), PART_MAX_BYTES) : value,
      ]),
    ),
  );
}

export const FIVE_PARTS_COPY = {
  title: 'What happened, in five parts',
  labels: {
    what_changed: 'What changed',
    where: 'Where',
    likely_cause: 'Likely cause',
    next_step: 'One next step',
    what_tested: 'What we tested',
  } satisfies Record<FivePart, string>,
  howSeen: 'How it was seen',
};

/** The values of `public.changes.source`, each as a reader is told it. */
export const SOURCE_LABELS: Readonly<Record<string, string>> = {
  full_audit: 'Full audit',
  daily_look: 'Daily watch',
  hourly_robots_read: 'Hourly robots.txt read',
  deploy_look: 'Deploy check',
  rival_look: 'Competitor check',
  fix_retest: 'Fix retest',
};

/**
 * How the change was seen, in words: the label of `changes.source`. Null when the row does not say,
 * and for a value with no label, so a stored token is not shown to a reader.
 */
export function howSeen({ source }: Pick<Change, 'source'>): string | null {
  return source != null && Object.hasOwn(SOURCE_LABELS, source) ? SOURCE_LABELS[source]! : null;
}

/** The five parts as labelled lines in order, then how it was seen when `howSeen` can say. */
export function fivePartLines(
  parts: FiveParts,
  source: string | null,
): { label: string; text: string }[] {
  const lines = FIVE_PARTS.map((key) => ({
    label: FIVE_PARTS_COPY.labels[key],
    text: parts[key],
  }));
  const seen = howSeen({ source });
  return seen === null ? lines : [...lines, { label: FIVE_PARTS_COPY.howSeen, text: seen }];
}
