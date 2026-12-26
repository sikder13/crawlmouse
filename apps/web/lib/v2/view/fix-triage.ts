/**
 * Which fixes may be recommended first, and in what order (S-07).
 *
 * A fix is eligible to rank only when it is
 *   - reproducible: the last check detected it, its page is not gone, and its confidence is not
 *     `inconclusive`;
 *   - safe: it has written steps (a packet with at least one `change` line);
 *   - retestable: its packet carries a verify command, and its status is one a re-check can move
 *     (`open` or `reopened`).
 * `fixEligibility` returns every reason a fix falls short, so a reader can see why it is held back.
 *
 * The groups:
 *   - Fix now: eligible fixes whose recommendation class is `confirmed_defect` or
 *     `documented_requirement`, not marked intentional.
 *   - Opportunities: eligible fixes of the other classes (`best_practice`, `experimental`), not
 *     marked intentional.
 *   - Needs review: everything else, including fixes marked intentional. The fix object is carried
 *     as it is, so its evidence is kept.
 *
 * Fix now and Opportunities are ordered by `compareFixes`: consequence, then confidence, then
 * reach, then effort, then the fix's number and id, so equal fixes keep one order.
 */
import type { Confidence, Fix, RecommendationClass } from '@crawlmouse/types/v2';

export type EligibilityReason =
  | 'not_detected'
  | 'page_gone'
  | 'inconclusive'
  | 'no_steps'
  | 'no_verify'
  | 'not_retestable';

export interface Eligibility {
  reproducible: boolean;
  safe: boolean;
  retestable: boolean;
  eligible: boolean;
  /** Why the fix is not eligible, in the order the checks run; empty when it is. */
  reasons: EligibilityReason[];
}

export type EligibilityInput = Pick<
  Fix,
  'last_state' | 'gone' | 'confidence' | 'packet' | 'status'
>;

/** The statuses a re-check can move: a fix in any other status has nothing left to retest. */
const RETESTABLE = new Set<Fix['status']>(['open', 'reopened']);

/**
 * `packeted` holds the ids of the fixes with a packet, for a reader that left the packets unread: a
 * packet has a `change` line and a verify command (FixPacketSchema), so having one is what is asked.
 */
export function fixEligibility(
  f: EligibilityInput & Partial<Pick<Fix, 'id'>>,
  packeted?: ReadonlySet<string>,
): Eligibility {
  const unread = packeted !== undefined && f.id !== undefined && packeted.has(f.id);
  const reproducibleReasons: EligibilityReason[] = [];
  if (f.last_state !== 'detected') reproducibleReasons.push('not_detected');
  if (f.gone !== null) reproducibleReasons.push('page_gone');
  if (f.confidence === 'inconclusive') reproducibleReasons.push('inconclusive');

  const safeReasons: EligibilityReason[] = [];
  if (f.packet === null ? !unread : f.packet.change.length === 0) safeReasons.push('no_steps');

  const retestReasons: EligibilityReason[] = [];
  if (f.packet === null ? !unread : f.packet.verify.command.trim() === '')
    retestReasons.push('no_verify');
  if (!RETESTABLE.has(f.status)) retestReasons.push('not_retestable');

  const reasons = [...reproducibleReasons, ...safeReasons, ...retestReasons];
  return {
    reproducible: reproducibleReasons.length === 0,
    safe: safeReasons.length === 0,
    retestable: retestReasons.length === 0,
    eligible: reasons.length === 0,
    reasons,
  };
}

export type RankInput = Pick<
  Fix,
  'id' | 'number' | 'effect' | 'confidence' | 'affected_pages' | 'effort'
>;

/** Consequence: the estimated points across both grades, to two places so float noise cannot order. */
export const consequenceOf = (f: Pick<Fix, 'effect'>): number =>
  Math.round(((f.effect.technical_seo ?? 0) + (f.effect.ai_readability ?? 0)) * 100);

const CONFIDENCE_ORDER: Record<Confidence, number> = { confirmed: 2, likely: 1, inconclusive: 0 };

/**
 * Effort in minutes: as stored for `minutes`, an hour per template per deploy for `templates`.
 * A fix with no effort recorded sorts after every fix with one.
 */
export function effortMinutes(f: Pick<Fix, 'effort'>): number {
  if (f.effort === null) return Number.POSITIVE_INFINITY;
  if (f.effort.kind === 'minutes') return f.effort.minutes;
  return f.effort.templates * f.effort.deploys * 60;
}

/** Consequence (higher first), confidence, reach (more pages first), effort (less first), number, id. */
export function compareFixes(a: RankInput, b: RankInput): number {
  return (
    consequenceOf(b) - consequenceOf(a) ||
    CONFIDENCE_ORDER[b.confidence] - CONFIDENCE_ORDER[a.confidence] ||
    b.affected_pages - a.affected_pages ||
    compareEffort(a, b) ||
    a.number - b.number ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

function compareEffort(a: RankInput, b: RankInput): number {
  const x = effortMinutes(a);
  const y = effortMinutes(b);
  return x === y ? 0 : x < y ? -1 : 1;
}

const FIX_NOW_CLASSES = new Set<RecommendationClass>([
  'confirmed_defect',
  'documented_requirement',
]);

export type ReviewReason = EligibilityReason | 'marked_intentional';

export interface TriagedFix<F extends Fix = Fix> {
  fix: F;
  eligibility: Eligibility;
  intentional: boolean;
  /**
   * Held in Fix now to be confirmed and fixed (`edgeConfirm`): the edge fix of a site whose AI
   * readability is withheld because its edge challenges automation. False for every other fix.
   */
  confirm: boolean;
}

export interface ReviewFix<F extends Fix = Fix> extends TriagedFix<F> {
  /** Why it is held for review: the eligibility reasons, then `marked_intentional` when marked. */
  reasons: ReviewReason[];
}

export interface Triage<F extends Fix = Fix> {
  fixNow: TriagedFix<F>[];
  needsReview: ReviewFix<F>[];
  opportunities: TriagedFix<F>[];
}

export interface TriageOptions {
  /** Ids of the fixes the site's owner marked as intentional. */
  intentional?: ReadonlySet<string>;
  /**
   * The check's AI readability is withheld because its edge challenges automation. The edge fix is
   * then kept in Fix now to be confirmed (`edgeConfirm`).
   */
  edgeWithheld?: boolean;
  /** Ids of the fixes with a packet, where the packets were left unread (`fixEligibility`). */
  packeted?: ReadonlySet<string>;
}

/** The reasons an edge fix may carry and still be confirmed and fixed: the edge hid the crawlers. */
const EDGE_WAIVED = new Set<EligibilityReason>(['not_detected', 'inconclusive', 'not_retestable']);
/** The states an edge measurement leaves: detected, or indeterminate behind the challenge. */
const EDGE_STATES = new Set<Fix['last_state']>(['detected', 'indeterminate']);
/** The statuses an edge fix can be confirmed from: open, or not verifiable behind the challenge. */
const EDGE_STATUSES = new Set<Fix['status']>(['open', 'reopened', 'unable_to_verify']);

/**
 * Whether a fix is the edge fix to confirm on a site whose AI readability is withheld by its edge:
 * an `edge_rule_blocks_crawler` fix with written steps and a verify command, still open or not
 * verifiable, last seen detected or indeterminate. Its `inconclusive` confidence, indeterminate
 * state and `unable_to_verify` status are what the challenge causes, so they do not hold it back.
 */
export function edgeConfirm(
  f: Fix,
  edgeWithheld: boolean,
  packeted?: ReadonlySet<string>,
): boolean {
  if (!edgeWithheld || f.type !== 'edge_rule_blocks_crawler') return false;
  if (!EDGE_STATES.has(f.last_state) || !EDGE_STATUSES.has(f.status)) return false;
  return fixEligibility(f, packeted).reasons.every((r) => EDGE_WAIVED.has(r));
}

export function triageFixes<F extends Fix>(
  fixes: readonly F[],
  { intentional = new Set(), edgeWithheld = false, packeted }: TriageOptions = {},
): Triage<F> {
  const out: Triage<F> = { fixNow: [], needsReview: [], opportunities: [] };
  for (const fix of fixes) {
    const eligibility = fixEligibility(fix, packeted);
    const marked = intentional.has(fix.id);
    const confirm = !marked && edgeConfirm(fix, edgeWithheld, packeted);
    const row = { fix, eligibility, intentional: marked, confirm };
    if (confirm) {
      out.fixNow.push(row);
    } else if (!eligibility.eligible || marked) {
      const reasons: ReviewReason[] = [...eligibility.reasons];
      if (marked) reasons.push('marked_intentional');
      out.needsReview.push({ ...row, reasons });
    } else if (FIX_NOW_CLASSES.has(fix.recommendation_class)) {
      out.fixNow.push(row);
    } else {
      out.opportunities.push(row);
    }
  }
  const byRank = (a: TriagedFix<F>, b: TriagedFix<F>) => compareFixes(a.fix, b.fix);
  // An edge fix to confirm comes first: until it is made, nothing behind the edge can be measured.
  out.fixNow.sort((a, b) => Number(b.confirm) - Number(a.confirm) || byRank(a, b));
  out.opportunities.sort(byRank);
  out.needsReview.sort(byRank);
  return out;
}

/** The plain statement for a result with no finding at all (the all-clear card only). */
export const NOTHING_MATERIAL = 'Nothing material is wrong';
