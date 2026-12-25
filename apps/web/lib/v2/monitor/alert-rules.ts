/**
 * Which of a check's changes each alert rule fires on (CC-28 D5). Pure: the caller reads the check,
 * its changes, the account's rules and what the rules compare against, and sends what this returns.
 *
 * The rule that applies to a kind is the site's own rule of that kind when it has one, else the
 * account's. A disabled rule, a rule with no channel, a site's first check and a `baseline` row fire
 * nothing; every change named is one of `changes` with this check's and this site's ids.
 *
 * What each kind fires on, as the screens describe it (`ALERT_LABELS`, copy/site.ts):
 * - `crawler_blocked`, "A crawler becomes blocked": an `opened` or `changed` crawler-access row whose
 *   crawler's verdict at this check is one of `BLOCKING_VERDICTS`, the pair the Alerts and Site views
 *   name for this rule, and was not one at the check before. A crawler that lost access without being
 *   blocked (challenged, rate limited) is `any_change`'s.
 * - `text_drop`, "Text without JavaScript drops more than N points": an `opened` text-without-JavaScript
 *   row, when the site's share of text without JavaScript fell by more than `threshold_points`
 *   percentage points from the check before (`textDropPoints`). The engine writes that subject only
 *   as a client-rendered-template fix's row, so a further drop while the fix stays open has no row to
 *   name and alerts nothing (spec 28, known gaps; alert-rules.test.ts pins the engine's side).
 * - `grade_letter_moved`, "A grade moves a full letter": a row with a grade delta whose letter moved:
 *   B to C does, B to B+ does not.
 * - `new_orphans`: an `opened` orphan-pages row.
 * - `fix_regressed`, "A fix you marked done regresses": an `opened` row of a fix that was reopened at
 *   this check from `marked_done` or `unable_to_verify` (which only a marked-done fix reaches), or from
 *   `verified` when the fix had been marked done before it was verified: we proved it fixed and it
 *   broke (note 055). A fix a check verified that nobody marked done is not one "you marked done".
 * - `any_change`: every row.
 *
 * A recovery notice (issue #537): a rule of a kind in `RECOVERING_KINDS` also fires on a `resolved` row
 * when an alert of that kind was sent for the same problem since it was last resolved. It needs
 * `earlier`; without it no rule fires on a recovery.
 */
import type { AlertRule, Change, FixEvent, GradeLetter, Verdict } from '@crawlmouse/types/v2';

/** The verdicts "blocked" names (FACTS I2): view/alerts.ts and view/site.ts name the same two. */
export const BLOCKING_VERDICTS: readonly Verdict[] = ['disallowed_by_robots', 'blocked_by_ua_rule'];

export type AlertChange = Pick<
  Change,
  'id' | 'site_id' | 'check_id' | 'kind' | 'subject' | 'ua' | 'fix_id' | 'grade_deltas'
>;
export type AlertRuleInput = Pick<
  AlertRule,
  'id' | 'site_id' | 'kind' | 'enabled' | 'threshold_points' | 'channels'
>;
export interface AlertFixEvent {
  fix_id: string;
  kind: FixEvent['kind'];
  at: string;
  /** The check that measured it; marked_done has none. */
  check_id?: string | null;
}

export interface AlertInput {
  siteId: string;
  checkId: string;
  /** The site's first check: it has nothing to compare with, so it alerts nothing. */
  firstCheck: boolean;
  changes: readonly AlertChange[];
  /** The account's rules: account-wide ones and per-site ones, of any site. */
  rules: readonly AlertRuleInput[];
  /** Each crawler's verdict at this check and at the one before (null when there is none). */
  verdicts: {
    now: Readonly<Record<string, Verdict>>;
    before: Readonly<Record<string, Verdict>> | null;
  };
  /** The site's share of text without JavaScript (0 to 1) at the check before and at this one. */
  textShare: { before: number | null; now: number | null };
  /** The events of the fixes the changes name. */
  fixEvents: readonly AlertFixEvent[];
  /** What earlier checks found and alerted on; absent while recovery notices are off. */
  earlier?: EarlierAlerts;
}

/** The site's rows at earlier checks for the problems this check resolved, and the alerts sent for them. */
export interface EarlierAlerts {
  rows: readonly EarlierRow[];
  /** The `alert_events` rows recorded `sent` at those checks. */
  sent: readonly { rule_id: string; change_ids: readonly string[] }[];
}
export type EarlierRow = Pick<AlertChange, 'id' | 'kind' | 'subject' | 'ua' | 'fix_id'> & {
  detected_at: string;
};

export interface FiredAlert {
  ruleId: string;
  kind: AlertRule['kind'];
  channels: AlertRule['channels'];
  changeIds: string[];
  /** Those of `changeIds` that are recoveries of a problem this kind of rule alerted on; absent for none. */
  recovered?: string[];
}

/**
 * The kinds that send a recovery notice. A letter that moves back already fires `grade_letter_moved`,
 * and `any_change` fires on every row.
 */
export const RECOVERING_KINDS: ReadonlySet<AlertRule['kind']> = new Set([
  'crawler_blocked',
  'text_drop',
  'new_orphans',
  'fix_regressed',
]);

/** What names a problem from one check to the next: its fix, else the crawler; null for neither. */
export function problemKey(c: Pick<AlertChange, 'subject' | 'ua' | 'fix_id'>): string | null {
  if (c.fix_id !== null) return `fix:${c.fix_id}`;
  return c.subject === 'crawler_access' && c.ua !== null ? `crawler:${c.ua}` : null;
}

/** The kinds of rule that sent an alert for the problem `c` resolves, since it was last resolved. */
function alertedKinds(c: AlertChange, i: AlertInput): Set<AlertRule['kind']> {
  const out = new Set<AlertRule['kind']>();
  const key = problemKey(c);
  if (c.kind !== 'resolved' || key === null || !i.earlier) return out;
  const rows = i.earlier.rows
    .filter((r) => problemKey(r) === key)
    .sort((a, b) => Date.parse(a.detected_at) - Date.parse(b.detected_at));
  const since = rows.map((r) => r.kind).lastIndexOf('resolved');
  const open = new Set(rows.slice(since + 1).map((r) => r.id));
  const kindOf = new Map(i.rules.map((r) => [r.id, r.kind]));
  for (const s of i.earlier.sent) {
    const kind = kindOf.get(s.rule_id);
    if (kind !== undefined && s.change_ids.some((id) => open.has(id))) out.add(kind);
  }
  return out;
}

/** How far the share fell, in percentage points to four places; null without both shares. */
export function textDropPoints(share: AlertInput['textShare']): number | null {
  if (share.before === null || share.now === null) return null;
  return Math.round((share.before - share.now) * 1_000_000) / 10_000;
}

const letterOf = (g: GradeLetter) => g[0];

/**
 * The fixes reopened at this check from a marked-done state, each with when it was last marked done
 * before that (null when its events hold no `marked_done`, which only an `unable_to_verify` reached
 * some other way would be). The alert mail says that date (F-254).
 */
/** When a regressed fix was last marked done, and verified when that is the state it broke from. */
export interface Regression {
  markedDoneAt: string | null;
  verifiedAt: string | null;
}

export function regressedFixes(
  checkId: string,
  events: readonly AlertFixEvent[],
): Map<string, Regression> {
  const byFix = new Map<string, AlertFixEvent[]>();
  for (const e of events) byFix.set(e.fix_id, [...(byFix.get(e.fix_id) ?? []), e]);
  const out = new Map<string, Regression>();
  for (const [fixId, list] of byFix) {
    const ordered = [...list].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    ordered.forEach((e, k) => {
      if (e.kind !== 'reopened' || e.check_id !== checkId) return;
      const prior = ordered[k - 1];
      const marked = ordered
        .slice(0, k)
        .filter((x) => x.kind === 'marked_done')
        .at(-1);
      const fromMarked = prior?.kind === 'marked_done' || prior?.kind === 'unable_to_verify';
      // Verified, and marked done before that: proved fixed, then broken (note 055).
      const fromVerified = prior?.kind === 'verified' && marked !== undefined;
      if (!fromMarked && !fromVerified) return;
      out.set(fixId, {
        markedDoneAt: marked?.at ?? null,
        verifiedAt: fromVerified ? prior.at : null,
      });
    });
  }
  return out;
}

type Matcher = (c: AlertChange, rule: AlertRuleInput) => boolean;

function matchers(i: AlertInput): Record<AlertRule['kind'], Matcher> {
  const blocking = (v: Verdict | undefined) => v !== undefined && BLOCKING_VERDICTS.includes(v);
  const drop = textDropPoints(i.textShare);
  const regressed = regressedFixes(i.checkId, i.fixEvents);
  return {
    crawler_blocked: (c) =>
      c.subject === 'crawler_access' &&
      c.ua !== null &&
      (c.kind === 'opened' || c.kind === 'changed') &&
      blocking(i.verdicts.now[c.ua]) &&
      !blocking(i.verdicts.before?.[c.ua]),
    text_drop: (c, rule) =>
      c.kind === 'opened' &&
      c.subject === 'text_without_js' &&
      drop !== null &&
      rule.threshold_points !== null &&
      drop > rule.threshold_points,
    grade_letter_moved: (c) =>
      c.grade_deltas.some((g) => letterOf(g.from_grade) !== letterOf(g.to_grade)),
    new_orphans: (c) => c.kind === 'opened' && c.subject === 'orphans',
    fix_regressed: (c) => c.kind === 'opened' && c.fix_id !== null && regressed.has(c.fix_id),
    any_change: () => true,
  };
}

/** The rule of each kind that applies to the site: its own, else the account's. */
function applicableRules(i: AlertInput): AlertRuleInput[] {
  const byKind = new Map<AlertRule['kind'], AlertRuleInput>();
  for (const r of i.rules) if (r.site_id === i.siteId) byKind.set(r.kind, r);
  for (const r of i.rules) if (r.site_id === null && !byKind.has(r.kind)) byKind.set(r.kind, r);
  return [...byKind.values()];
}

export function evaluateAlerts(i: AlertInput): FiredAlert[] {
  if (i.firstCheck) return [];
  const changes = i.changes.filter(
    (c) => c.check_id === i.checkId && c.site_id === i.siteId && c.kind !== 'baseline',
  );
  if (changes.length === 0) return [];
  const match = matchers(i);
  const alerted = new Map(changes.map((c) => [c.id, alertedKinds(c, i)]));
  const out: FiredAlert[] = [];
  for (const rule of applicableRules(i)) {
    if (!rule.enabled || rule.channels.length === 0) continue;
    const recovers = (c: AlertChange) =>
      RECOVERING_KINDS.has(rule.kind) && alerted.get(c.id)!.has(rule.kind);
    const recovered = [...new Set(changes.filter(recovers).map((c) => c.id))];
    const ids = [
      ...new Set(changes.filter((c) => match[rule.kind](c, rule) || recovers(c)).map((c) => c.id)),
    ];
    if (ids.length)
      out.push({
        ruleId: rule.id,
        kind: rule.kind,
        channels: [...rule.channels],
        changeIds: ids,
        ...(recovered.length ? { recovered } : {}),
      });
  }
  return out;
}
