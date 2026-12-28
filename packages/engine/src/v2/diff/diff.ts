/**
 * CC-19: one check of a site against the one before it, as fix lifecycle steps and change rows.
 * Pure: no database, queue or network. The same input gives byte-identical output, and listing the
 * fixes, events or outcomes in another order does not change it ('determinism' in diff.test.ts).
 *
 * Each fingerprint's outcome on this check moves its fix through LIFECYCLE (lifecycle.ts). A row is
 * written for an opening or a resolution only between two checks that both measured the subject:
 *
 * - A row is compared only between two checks whose job that measures it finished (owner rule R3,
 *   build/status.ts JOBS): the crawl for the Technical SEO grade, the deploy row and every fix but
 *   crawler access; the crawler tests for crawler, robots.txt and crawler-access fix rows; both for the
 *   AI readability grade. Each family is compared with its own baseline (`Baselines`): the latest check
 *   whose job finished. On a check whose job did not finish, that job's `not_detected` is read as
 *   `indeterminate`, so it resolves nothing; a fix it detects still opens.
 * - On the first graded check of a site (no previous), a fix it opens writes a row. There is no
 *   check to compare a grade, a crawler or robots.txt with, so those rows are not written.
 * - When the two checks were graded under different `grade_version`s, the only row is one baseline
 *   row; the fixes still move.
 * - When the coverage a fix type depends on changed (the page cap, or the sample: COVERAGE_DEPENDENCE),
 *   a fix of that type is not resolved (`not_detected` is read as `indeterminate`) and writes no row.
 * - An existing fix writes a row only if the previous check measured it (its last measurement is
 *   the previous check, and found it or found it gone); a new fix, only if the previous check ran its
 *   detector. The one exception is a fix that is `unable_to_verify`: the check that set that status
 *   could not measure it by definition, and the mapping table gives its next measurement a row.
 * - A crawler-access fix whose crawler has a row of its own that moved the same way, and tells no
 *   other fix, is told on that row (its `fix_id`) instead of a second one.
 * - An event about a fix dated at or after this check's finish (the owner marked it done since) makes
 *   the check's outcome for that fix count as absent: the measurement is older than the claim.
 * - A new fix's row also needs the previous check not to have reported its fingerprint
 *   indeterminate.
 * - With `originals` (issue #627), an outcome that would verify a fix listed there is read as
 *   `indeterminate` unless every original page of the fix passed.
 */
import {
  ChangeSchema,
  FixEventSchema,
  FixSchema,
  instant,
  type Change,
  type Check,
  type Fix,
  type FixEvent,
  type FixStatus,
  type FixType,
  type PageGone,
} from '@crawlmouse/types/v2';
import {
  baselineRow,
  crawlerRows,
  deployRow,
  fixRow,
  gradeRow,
  robotsRow,
  type RowContext,
} from './changes.js';
import { stableId } from './ids.js';
import { severityOf } from './severity.js';
import { EVENT_OF, LIFECYCLE, ROW_OF, statusOf, type Action, type Outcome } from './lifecycle.js';
import { lineDiff, type LineDiff } from './robots-diff.js';
import {
  COVERAGE_DEPENDENCE,
  FIX_JOB,
  FIX_SECTION,
  FIX_SUBJECT,
  type CoverageDependence,
} from './subjects.js';
import { JOBS, type Job } from '../build/status.js';
import type { Baselines, CheckSide, DiffInput, DiffResult, FixDraft } from './types.js';

const graded = (c: Check) => c.status === 'finished' || c.status === 'partial';
/** Every job of a side finished: what the AI readability grade, which reads them all, needs. */
const allDone = (s: CheckSide) => JOBS.every((j) => s.jobs[j]);

/** The baseline of each family when the pipeline names none: `previous`, where its job finished. */
function baselinesOf(input: DiffInput): Baselines {
  if (input.baselines) return input.baselines;
  const p = input.previous;
  return {
    crawl: p && p.jobs.crawl ? p : null,
    crawler_tests: p && p.jobs.crawler_tests ? p : null,
    complete: p && allDone(p) ? p : null,
  };
}
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function diffCheck(input: DiffInput): DiffResult {
  const { previous, current } = input;
  if (!graded(current.check)) return { fixes: [], events: [], changes: [] };
  checkInput(input);

  const at = current.check.finished_at!;
  const ctxOf = (against: CheckSide | null): RowContext => ({
    site_id: current.check.site_id,
    check_id: current.check.id,
    previous_check_id: against?.check.id ?? null,
    detected_at: at,
    pages_crawled: current.check.coverage!.pages_crawled,
  });
  const ctx = ctxOf(previous);
  const baselines = baselinesOf(input);
  const history = eventsByFix(input.fixes, input.events);
  const existing = new Map(input.fixes.map((f) => [f.fingerprint, f]));
  const outcomes = new Map(input.outcomes.map((o) => [o.fingerprint, o]));
  const sameGrading =
    previous !== null && previous.check.grade_version === current.check.grade_version;
  const coverageMoved = Object.fromEntries(
    JOBS.map((j) => [j, changedCoverage(baselines[j], current)]),
  ) as Record<Job, Set<CoverageDependence>>;
  let nextNumber = input.fixes.reduce((n, f) => Math.max(n, f.number), 0) + 1;
  const finished = instant(at);

  const fixes: Fix[] = [];
  /** The fixes this check detected: they rank ahead of live fixes it did not measure. */
  const found = new Set<string>();
  const events: FixEvent[] = [];
  const fixRows: { row: Change; fix: Fix }[] = [];
  for (const fingerprint of [...new Set([...existing.keys(), ...outcomes.keys()])].sort(byText)) {
    const before = existing.get(fingerprint) ?? null;
    const outcome = outcomes.get(fingerprint);
    const type = before?.type ?? (outcome?.state === 'detected' ? outcome.fix.type : null);
    let seen: Outcome = outcome?.state ?? 'absent';
    // An event about the fix dated at or after this check's finish (the owner marked it done since)
    // is not older than the check's measurement, so the measurement does not act on the fix. At the
    // same instant, acting would leave the history's order to the events' ids.
    const latest = before ? history.get(before.id)!.at(-1) : undefined;
    if (latest && instant(latest.at) >= finished) seen = 'absent';
    // R3: what a job that did not finish failed to find is not evidence that it is gone.
    if (seen === 'not_detected' && type && !current.jobs[FIX_JOB[type]]) seen = 'indeterminate';
    if (
      seen === 'not_detected' &&
      type &&
      coverageMoved[FIX_JOB[type]].has(COVERAGE_DEPENDENCE[type])
    ) {
      seen = 'indeterminate';
    }
    const prior = before?.status ?? 'none';
    // Issue #627: a fix whose original pages are known is verified only when every one of them passed.
    const originals = input.originals?.get(fingerprint);
    if (
      LIFECYCLE[seen][prior] === 'verify' &&
      originals !== undefined &&
      originals !== 'verified'
    ) {
      seen = 'indeterminate';
    }
    const action = LIFECYCLE[seen][prior];
    const draft = outcome?.state === 'detected' ? outcome.fix : null;
    const gone = outcome?.state === 'indeterminate' ? outcome.gone : null;
    const place = { fingerprint, at, ctx, number: nextNumber, seen, gone };
    const after = apply(action, before, draft, place);
    if (!after) continue;
    if (action === 'insert') nextNumber++;
    if (after !== before) fixes.push(after);
    if (action === 'insert' || action === 'refresh' || action === 'reopen') found.add(after.id);
    const kind = EVENT_OF[action];
    if (kind) events.push(event(after, kind, current.check.id, at));
    const rowKind = ROW_OF[action];
    if (!rowKind || (!sameGrading && previous !== null)) continue;
    const job = FIX_JOB[after.type];
    if (coverageMoved[job].has(COVERAGE_DEPENDENCE[after.type])) continue;
    // The check this fix's row compares with: the one that last measured it, when that is `previous`
    // (a finding there is evidence whatever its jobs), else the baseline of the fix's job.
    const base =
      before !== null && previous !== null && before.last_measured_check_id === previous.check.id
        ? previous
        : baselines[job];
    const measuredBefore =
      previous === null
        ? action === 'insert'
        : base === null
          ? false
          : before === null
            ? base.detectors.includes(after.type) && !base.indeterminate.includes(fingerprint)
            : (before.last_measured_check_id === base.check.id &&
                before.last_state !== 'indeterminate') ||
              // The table's own exception: unable_to_verify waits for the next check that can measure
              // the fix, and that check's answer is the row, though the check before could not measure.
              prior === 'unable_to_verify';
    if (!measuredBefore) continue;
    fixRows.push({
      row: fixRow(
        previous === null ? ctx : ctxOf(base),
        after,
        rowKind,
        prior,
        history.get(after.id) ?? [],
      ),
      fix: after,
    });
  }

  // A fix's effect names the fix that absorbed it by that fix's number, known once every fix is placed.
  // Only a fix this check found can be named: one it left as it was (the owner acted on it after the
  // check finished) is ranked after the found ones, so it is not the higher-ranked fix.
  const numberOf = new Map(
    [...input.fixes, ...fixes].filter((f) => found.has(f.id)).map((f) => [f.fingerprint, f.number]),
  );
  for (const f of fixes) {
    if (!found.has(f.id)) continue;
    const outcome = outcomes.get(f.fingerprint);
    const by = outcome?.state === 'detected' ? outcome.fix.absorbed_by_fingerprint : null;
    if (by !== null) f.effect = { ...f.effect, absorbed_by: numberOf.get(by) ?? null };
  }

  const byNumber = (a: Fix, b: Fix) => a.number - b.number;
  fixes.splice(0, fixes.length, ...reranked(input.fixes, fixes, found).sort(byNumber));
  const order = new Map(fixes.map((f, k) => [f.id, k]));
  events.sort((a, b) => order.get(a.fix_id)! - order.get(b.fix_id)!);
  fixRows.sort((a, b) => byNumber(a.fix, b.fix));
  const changes = changeRows(ctxOf, previous, current, sameGrading, baselines, fixRows);
  // The contract's own schemas have the last word: a record they reject is never returned.
  for (const f of fixes) FixSchema.parse(f);
  for (const e of events) FixEventSchema.parse(e);
  for (const c of changes) ChangeSchema.parse(c);
  return { fixes, events, changes };
}

/**
 * The fixes this check changed, with the site's live fixes (all but `verified_resolved`) ranked 1
 * to n. The fixes found on this check come first, in the detector's order; then the live fixes it
 * did not measure, by their stored rank; number breaks a tie in either. The contract describes rank
 * as the order at the last measured check, and its tests hold live ranks distinct; a detector ranks
 * only what it found, so the ranks are settled here. A fix whose rank alone moved is returned too.
 */
function reranked(
  before: readonly Fix[],
  changed: readonly Fix[],
  found: ReadonlySet<string>,
): Fix[] {
  const now = new Map(before.map((f) => [f.id, f]));
  for (const f of changed) now.set(f.id, f);
  const live = [...now.values()]
    .filter((f) => f.status !== 'verified_resolved')
    .sort(
      (a, b) => +found.has(b.id) - +found.has(a.id) || a.rank! - b.rank! || a.number - b.number,
    );
  const out = new Map(changed.map((f) => [f.id, f]));
  live.forEach((f, k) => {
    if (f.rank !== k + 1) out.set(f.id, { ...f, rank: k + 1 });
  });
  return [...out.values()];
}

/** The rows of a check, in order: crawlers, robots.txt, grade, deploy, then fixes by number. */
function changeRows(
  ctxOf: (against: CheckSide | null) => RowContext,
  previous: CheckSide | null,
  current: CheckSide,
  sameGrading: boolean,
  baselines: Baselines,
  fixRows: { row: Change; fix: Fix }[],
): Change[] {
  if (previous === null) return fixRows.map((r) => r.row);
  if (!sameGrading) {
    return [
      baselineRow(ctxOf(previous), previous.check.grade_version, current.check.grade_version),
    ];
  }
  // R3: each family compares with the latest check whose job finished, and only when this check's did.
  const tests = current.jobs.crawler_tests ? baselines.crawler_tests : null;
  const crawl = current.jobs.crawl ? baselines.crawl : null;
  const robots = tests ? robotsChange(tests, current) : null;
  const crawlers = tests ? crawlerRows(ctxOf(tests), tests.check, current.check, robots) : [];
  // A crawler-access fix is told on its crawler's row when that row moved the same way (both
  // opened, or both resolved) and tells no other fix yet; otherwise the fix keeps a row of its own.
  const told = new Set<string>();
  for (const { row, fix } of fixRows) {
    if (FIX_SUBJECT[fix.type] !== 'crawler_access') continue;
    const k = crawlers.findIndex(
      (c) =>
        c.ua !== null && fix.crawler_uas.includes(c.ua) && c.kind === row.kind && c.fix_id === null,
    );
    if (k < 0) continue;
    told.add(row.id);
    crawlers[k] = withFix(crawlers[k]!, fix);
  }
  const robotsQuoted = crawlers.some((c) => c.cause?.diff);
  // The Technical SEO grade reads the crawl; AI readability reads every job. One row carries both
  // when they compare with the same check, as before R3; otherwise each grade has its own.
  const ai = allDone(current) ? baselines.complete : null;
  const grades =
    crawl && ai && crawl.check.id === ai.check.id
      ? [gradeRow(ctxOf(crawl), crawl.check, current.check)]
      : [
          crawl ? gradeRow(ctxOf(crawl), crawl.check, current.check, ['technical_seo']) : null,
          ai ? gradeRow(ctxOf(ai), ai.check, current.check, ['ai_readability']) : null,
        ];
  return [
    ...crawlers,
    ...(robots && tests && !robotsQuoted ? [robotsRow(ctxOf(tests), robots)] : []),
    ...[...grades, crawl ? deployRow(ctxOf(crawl), crawl.check, current.check) : null].filter(
      (r): r is Change => r !== null,
    ),
    ...fixRows.filter((r) => !told.has(r.row.id)).map((r) => r.row),
  ];
}

/**
 * A crawler row that now carries the fix told on it; its id follows, as it names the fix, and so
 * does its severity, which the fix's effect can raise.
 */
function withFix(row: Change, fix: Fix): Change {
  return {
    ...row,
    id: stableId('change', row.id, fix.id),
    severity: severityOf(row, fix),
    fix_id: fix.id,
  };
}

/** The robots.txt diff, when both checks read the file and it changed. */
function robotsChange(previous: CheckSide, current: CheckSide): LineDiff | null {
  if (previous.robots_txt === null || current.robots_txt === null) return null;
  const diff = lineDiff(previous.robots_txt, current.robots_txt);
  return diff.removed.length + diff.added.length > 0 ? diff : null;
}

/** Which kinds of coverage differ between the two checks. */
function changedCoverage(previous: CheckSide | null, current: CheckSide): Set<CoverageDependence> {
  const moved = new Set<CoverageDependence>();
  if (previous === null) return moved;
  const was = previous.check.coverage!;
  const now = current.check.coverage!;
  if (previous.page_cap !== current.page_cap) moved.add('page_cap');
  if (
    was.sample_strategy.method !== now.sample_strategy.method ||
    was.sample_strategy.max_pages !== now.sample_strategy.max_pages ||
    was.pages_sampled !== now.pages_sampled
  ) {
    moved.add('sample');
  }
  return moved;
}

interface Place {
  fingerprint: string;
  at: string;
  ctx: RowContext;
  /** The number a new fix takes. */
  number: number;
  /** What this check found, as the lifecycle reads it. */
  seen: Outcome;
  /** The subject page was gone, when the outcome was indeterminate for that reason. */
  gone: PageGone | null;
}

/** The fix after `action`: the same object when it is left as it was (null when there is none). */
function apply(action: Action, fix: Fix | null, draft: FixDraft | null, place: Place): Fix | null {
  const checkId = place.ctx.check_id;
  switch (action) {
    case 'untouched':
      return fix;
    case 'insert':
      return inserted(draft!, place);
    case 'refresh':
      return measured(fix!, draft!, checkId);
    case 'remeasure':
      return {
        ...fix!,
        last_state: place.seen === 'not_detected' ? 'not_detected' : 'indeterminate',
        last_measured_check_id: checkId,
        gone: place.gone,
      };
    case 'reopen':
      return { ...measured(fix!, draft!, checkId), status: 'reopened' };
    case 'verify':
      return {
        ...fix!,
        status: 'verified_resolved',
        last_state: 'not_detected',
        last_measured_check_id: checkId,
        rank: null,
        gone: null,
      };
    case 'unable_to_verify':
      return {
        ...fix!,
        status: 'unable_to_verify',
        last_state: 'indeterminate',
        last_measured_check_id: checkId,
        gone: place.gone,
      };
  }
}

/** A fix found again: what the detector measured replaces what it measured last time. */
function measured(fix: Fix, draft: FixDraft, checkId: string): Fix {
  return {
    ...fix,
    last_state: 'detected',
    last_measured_check_id: checkId,
    confidence: draft.confidence,
    affected_pages: draft.affected_pages,
    rank: draft.rank,
    effect: draft.effect,
    before_after: draft.before_after,
    packet: draft.packet,
    gone: null,
  };
}

function inserted(draft: FixDraft, place: Place): Fix {
  const site = place.ctx.site_id;
  return {
    id: stableId('fix', site, place.fingerprint),
    site_id: site,
    fingerprint: place.fingerprint,
    number: place.number,
    type: draft.type,
    section: draft.section,
    title: draft.title,
    detail: draft.detail,
    recommendation_class: draft.recommendation_class,
    status: 'open',
    last_state: 'detected',
    last_measured_check_id: place.ctx.check_id,
    first_seen_check_id: place.ctx.check_id,
    confidence: draft.confidence,
    affected_pages: draft.affected_pages,
    template_key: draft.template_key,
    crawler_uas: draft.crawler_uas,
    rank: draft.rank,
    effect: draft.effect,
    effort: draft.effort,
    before_after: draft.before_after,
    packet: draft.packet,
    gone: null,
  };
}

function event(
  fix: Fix,
  kind: Exclude<FixEvent['kind'], 'marked_done'>,
  checkId: string,
  at: string,
): FixEvent {
  return {
    id: stableId('event', fix.id, checkId, kind),
    fix_id: fix.id,
    at,
    kind,
    check_id: checkId,
  };
}

/** Each fix's events in the order they happened: by time, then by id where two share an instant. */
function eventsByFix(fixes: readonly Fix[], events: readonly FixEvent[]): Map<string, FixEvent[]> {
  const out = new Map<string, FixEvent[]>(fixes.map((f) => [f.id, []]));
  for (const e of events) {
    const list = out.get(e.fix_id);
    if (!list) throw new Error(`diffCheck: event ${e.id} belongs to no fix given`);
    list.push(e);
  }
  for (const list of out.values()) {
    list.sort((a, b) => instant(a.at) - instant(b.at) || byText(a.id, b.id));
  }
  for (const f of fixes) {
    const status: FixStatus = statusOf(out.get(f.id)!);
    if (status !== f.status) {
      throw new Error(
        `diffCheck: fix ${f.id} has status ${f.status}, but its events say ${status}`,
      );
    }
  }
  return out;
}

/** Refuses input that contradicts itself, rather than diffing it into something plausible. */
function checkInput({ previous, baselines, current, fixes, events, outcomes }: DiffInput): void {
  // The stored records must be the contract's, as the returned ones are: ranking reads a live
  // fix's rank, and ordering reads each event's time.
  for (const f of fixes) FixSchema.parse(f);
  for (const e of events) FixEventSchema.parse(e);
  const site = current.check.site_id;
  if (previous) {
    if (previous.check.site_id !== site)
      throw new Error('diffCheck: the previous check is another site’s');
    if (!graded(previous.check)) throw new Error('diffCheck: the previous check was not graded');
  }
  for (const [family, b] of Object.entries(baselines ?? {}) as [
    keyof Baselines,
    CheckSide | null,
  ][]) {
    if (b === null) continue;
    if (b.check.site_id !== site)
      throw new Error(`diffCheck: the ${family} baseline is another site’s`);
    if (!(family === 'complete' ? allDone(b) : b.jobs[family]))
      throw new Error(`diffCheck: the ${family} baseline's job did not finish`);
    if (instant(b.check.finished_at!) >= instant(current.check.finished_at!))
      throw new Error(`diffCheck: the ${family} baseline did not finish earlier than this check`);
  }
  if (previous) {
    if (instant(previous.check.finished_at!) >= instant(current.check.finished_at!)) {
      throw new Error('diffCheck: the previous check did not finish earlier than this one');
    }
  }
  const byFingerprint = new Map<string, Fix>();
  const numbers = new Set<number>();
  const ids = new Set<string>();
  for (const f of fixes) {
    if (f.site_id !== site) throw new Error(`diffCheck: fix ${f.id} is another site’s`);
    if (FIX_SECTION[f.type] !== f.section) {
      throw new Error(`diffCheck: fix ${f.id} is a ${f.type} in section ${f.section}`);
    }
    if (numbers.has(f.number)) throw new Error(`diffCheck: two fixes have number ${f.number}`);
    if (ids.has(f.id)) throw new Error(`diffCheck: two fixes have id ${f.id}`);
    numbers.add(f.number);
    ids.add(f.id);
    if (byFingerprint.has(f.fingerprint)) {
      throw new Error(`diffCheck: fingerprint ${f.fingerprint} is on two fixes`);
    }
    byFingerprint.set(f.fingerprint, f);
  }
  for (const side of previous ? [previous, current] : [current]) {
    const uas = side.check.crawlers.map((r) => r.ua);
    if (new Set(uas).size !== uas.length) {
      throw new Error(`diffCheck: check ${side.check.id} lists a crawler twice`);
    }
  }
  const reportedIndeterminate = outcomes
    .filter((o) => o.state === 'indeterminate')
    .map((o) => o.fingerprint)
    .sort(byText);
  if (reportedIndeterminate.join() !== [...current.indeterminate].sort(byText).join()) {
    throw new Error(
      'diffCheck: the check’s indeterminate fingerprints are not its indeterminate outcomes',
    );
  }
  const seen = new Set<string>();
  for (const o of outcomes) {
    if (seen.has(o.fingerprint))
      throw new Error(`diffCheck: fingerprint ${o.fingerprint} reported twice`);
    seen.add(o.fingerprint);
    const fix = byFingerprint.get(o.fingerprint);
    const type: FixType | undefined = o.state === 'detected' ? o.fix.type : fix?.type;
    if (o.state === 'detected' && fix && fix.type !== o.fix.type) {
      throw new Error(
        `diffCheck: fingerprint ${o.fingerprint} is a ${fix.type}, reported as type ${o.fix.type}`,
      );
    }
    if (o.state === 'detected' && !(Number.isInteger(o.fix.rank) && o.fix.rank >= 1)) {
      throw new Error(
        `diffCheck: fingerprint ${o.fingerprint} has rank ${o.fix.rank}, not 1 or more`,
      );
    }
    if (o.state === 'detected' && FIX_SECTION[o.fix.type] !== o.fix.section) {
      throw new Error(`diffCheck: a ${o.fix.type} reported in section ${o.fix.section}`);
    }
    if (type && !current.detectors.includes(type)) {
      throw new Error(
        `diffCheck: an outcome for ${type}, whose detector did not run on this check`,
      );
    }
  }
}
