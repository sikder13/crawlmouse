/**
 * What `diffCheck` reads and returns. The records are the v2 contract's (`@crawlmouse/types/v2`);
 * the rest is what the pipeline knows about a check that the contract does not store.
 */
import type { Job } from '../build/status.js';
import type { RepairState } from '../history/partition.js';
import type { Change, Check, Fix, FixEvent, FixType, PageGone } from '@crawlmouse/types/v2';

/** A check, with what the pipeline knows about it beyond the Check record. */
export interface CheckSide {
  check: Check;
  /** The most pages the crawl was allowed to fetch. Coverage does not carry it. */
  page_cap: number;
  /**
   * robots.txt as it was read: the empty string when the site has none, null when it could not be
   * read (so it was not measured). The Check record does not carry it.
   */
  robots_txt: string | null;
  /** The fix types whose detectors ran on this check. */
  detectors: readonly FixType[];
  /** The fingerprints its detectors reported `indeterminate`: run, but unable to measure. */
  indeterminate: readonly string[];
  /**
   * Whether each job of the check finished (build/status.ts JOBS; owner rule R3). A row is compared
   * only between two sides whose job that measures it finished; a finished check's jobs all did.
   */
  jobs: Readonly<Record<Job, boolean>>;
}

/**
 * For each family of rows, the check it is compared with: the latest graded check before this one whose
 * job finished (`crawl`, `crawler_tests`), or whose every job finished (`complete`, for the AI
 * readability grade, which reads both). Null when there is none.
 */
export type Baselines = Readonly<Record<Job | 'complete', CheckSide | null>>;

/**
 * What a detector reports for a problem it found. A new fix takes all of it. A fix found again takes
 * only what is measured (rank, effect, packet, affected pages, before/after and confidence; `measured`
 * in diff.ts) and keeps its label: type, section, title, detail, recommendation class, template,
 * crawlers and effort are the fix's as first found.
 */
export type FixDraft = Pick<
  Fix,
  | 'type'
  | 'section'
  | 'title'
  | 'detail'
  | 'recommendation_class'
  | 'confidence'
  | 'affected_pages'
  | 'template_key'
  | 'crawler_uas'
  | 'effect'
  | 'effort'
  | 'before_after'
  | 'packet'
> & {
  /**
   * Its order of impact among the fixes found on this check, lower first: an integer, 1 or more. The
   * diff turns it into the site's rank, 1 to n over every live fix (`reranked` in diff.ts).
   */
  rank: number;
  /**
   * The fingerprint of the fix found on this check that absorbed this one's effect (effects.ts), or
   * null. The diff turns it into that fix's number, `Effect.absorbed_by`.
   */
  absorbed_by_fingerprint: string | null;
};

/**
 * One detector's result for one fingerprint on this check. A fingerprint with no outcome was not
 * measured: its detector did not run, or did not report it. An `indeterminate` outcome says whether
 * the subject page was gone (404 or 410), which the fix then records (`Fix.gone`).
 */
export type DetectorOutcome =
  | { fingerprint: string; state: 'detected'; fix: FixDraft }
  | { fingerprint: string; state: 'not_detected' }
  | { fingerprint: string; state: 'indeterminate'; gone: PageGone | null };

export interface DiffInput {
  /** The last check of the site that was graded (finished or partial); null if there is none. */
  previous: CheckSide | null;
  /**
   * The check each family of rows is compared with (owner rule R3). Left out, each is `previous` when
   * that job finished on it, else null.
   */
  baselines?: Baselines;
  current: CheckSide;
  /** The site's fixes as they stand before this check. */
  fixes: readonly Fix[];
  /** Every event of those fixes. */
  events: readonly FixEvent[];
  outcomes: readonly DetectorOutcome[];
  /**
   * What this check says of each fix's original pages (history/partition.ts), by fingerprint, for the
   * fixes that have some. A fix named here is verified only when its state is `verified`. Left out,
   * the lifecycle alone decides.
   */
  originals?: ReadonlyMap<string, RepairState>;
}

export interface DiffResult {
  /** Fixes this check created or changed, whole, in `number` order. Unchanged fixes are absent. */
  fixes: Fix[];
  /** Events this check appended, in the order of the fixes they belong to. */
  events: FixEvent[];
  changes: Change[];
}
