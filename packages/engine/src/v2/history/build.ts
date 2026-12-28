/**
 * The repair history's part of the build (issue #627), run only when the caller passes
 * `BuildInput.repair_history`: what this check's detectors found failing, by fingerprint, and what it
 * says about the originals of each fix that has some. Both go into the stored built check, which the
 * save reads; neither reaches a Fix, `diff_inputs` or a grade.
 */
import type { FixType } from '@crawlmouse/types/v2';
import type { FixRecord } from '../grade/effects.js';
import { observer, type Measured } from './observe.js';
import { partitionOriginals, type Partition } from './partition.js';
import { RULE_VERSIONS } from './rule-versions.js';

/** The latest generation of one fix's originals, as the save before this check left it. */
export interface OriginalsGeneration {
  fix_id: string;
  fingerprint: string;
  rule_id: FixType;
  generation: number;
  rule_version: number;
  urls: readonly string[];
  /** The generation's latest re-check says every original passed; false when it has none. */
  verified: boolean;
}

/** The addresses one detector found failing on this check, as it spelled them. */
export interface AffectedAddresses {
  fingerprint: string;
  rule_id: FixType;
  /** The rule's version in the engine that built the check. */
  rule_version: number;
  urls: string[];
}

/** This check's re-check of one fix's originals. */
export interface OriginalsRecheck extends Partition {
  fix_id: string;
  fingerprint: string;
  generation: number;
  /** The version this check measured under; the generation's own is `originals_rule_version`. */
  rule_version: number;
  originals_rule_version: number;
}

/** What the stored built check carries for the save when the switch is on. */
export interface BuiltHistory {
  affected: AffectedAddresses[];
  rechecks: OriginalsRecheck[];
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A detected record a fix opens from: a crawler robots.txt turns away on purpose opens none. */
const opensFix = (r: FixRecord): boolean =>
  r.record.state === 'detected' && (r.family !== 'access' || r.record.opens_fix);

export function builtHistory(
  generations: readonly OriginalsGeneration[],
  measured: Measured,
): BuiltHistory {
  const failing = new Map(
    measured.records.flatMap((r) =>
      r.record.state === 'detected'
        ? [[r.record.fingerprint, r.record.affected_urls] as const]
        : [],
    ),
  );
  const observe = observer(measured);
  return {
    affected: measured.records
      .filter(opensFix)
      .map(({ record }) => ({
        fingerprint: record.fingerprint,
        rule_id: record.type,
        rule_version: RULE_VERSIONS[record.type],
        urls: [...record.affected_urls],
      }))
      .sort((a, b) => byText(a.fingerprint, b.fingerprint)),
    rechecks: generations
      .map((g): OriginalsRecheck => {
        const statuses = observe(g);
        const rule_version = RULE_VERSIONS[g.rule_id];
        const partition = partitionOriginals({
          originals: g.urls,
          originals_rule_version: g.rule_version,
          rule_version,
          observations: [
            ...[...statuses].map(([url, status]) => ({ url, status })),
            ...[...new Set(failing.get(g.fingerprint) ?? [])]
              .filter((url) => !statuses.has(url))
              .map((url) => ({ url, status: 'failed' as const })),
          ],
          previous: g.verified ? 'verified' : null,
        });
        return {
          fix_id: g.fix_id,
          fingerprint: g.fingerprint,
          generation: g.generation,
          rule_version,
          originals_rule_version: g.rule_version,
          ...partition,
        };
      })
      .sort((a, b) => byText(a.fingerprint, b.fingerprint)),
  };
}
