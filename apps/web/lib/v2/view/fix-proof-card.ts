/**
 * S-14: the fix proof card. One fix's retest, read from what the checks already store: the fix and
 * its append-only events, the site's checks, and the page rows of the check that found the fix and
 * of the check that measured it after the retest. Nothing new is stored.
 *
 * The card says only what the records hold:
 * - the outcome is the kind of the fix's last result event, the one the page's status line reads
 *   (`fixResultEvent`), also when its re-check finished after the check shown: `verified` is
 *   resolved, `reopened` is failed, `unable_to_verify` is unavailable; pending while it is marked
 *   done and no re-check has answered;
 * - before and after are the pages the fix affected when it was found, each looked up again at the
 *   later check and listed as passed, failed or unavailable, with counts;
 * - the plan's proofs: Free shows the site's first proven fix (`GATES.free.fixProofs`), Pro and
 *   Agency every one. A proof the plan keeps back is counted, not shown.
 */
import type { Check, Fix, FixEvent, PageResult } from '@crawlmouse/types/v2';
import { GATES, type Tier } from '../../entitlement-v2';
import { dayTimeZoned } from '../format';
import { count } from '../words';
import { provenAt } from './fix-proof-link';
import { cameAfter, eventsOf, fixResultEvent, type FixResultEvent } from './fix-result-event';

export type PageOutcome = 'passed' | 'failed' | 'unavailable';

export type ProofOutcome = 'resolved' | 'failed' | 'unavailable' | 'pending';

export interface ProofPage {
  url: string;
  outcome: PageOutcome;
  /** What the later check recorded of the page, in plain words. */
  note: string;
}

export interface FixProofCardView {
  fixId: string;
  title: string;
  outcome: ProofOutcome;
  /** The outcome in words, which never calls a fix resolved unless a re-check confirmed it. */
  outcomeLine: string;
  rule: string;
  /** The page the fix is about, or the template or page count when it covers several. */
  where: string;
  before: { at: string; value: string };
  after: { at: string; value: string } | null;
  counts: Record<PageOutcome, number>;
  pages: ProofPage[];
  /** How many affected pages the lists leave out, when there are more than the card lists. */
  more: number;
  /** Set when the plan keeps this proof back: Free's one proof per site is another fix's. */
  locked: { line: string; action: { label: string; href: string } } | null;
}

/** The most pages the card lists; the counts always cover every affected page. */
export const PROOF_PAGE_LIMIT = 30;

export const FIX_PROOF_CARD_COPY = {
  title: 'Fix proof',
  resolved: (at: string) => `Resolved: the re-check of ${at} confirmed the fix.`,
  failed: (at: string) => `Not fixed yet: the re-check of ${at} found it again.`,
  unavailable: (at: string) =>
    `Not confirmed: the re-check of ${at} could not measure it, so it is not shown as resolved.`,
  pending: 'Pending: marked done, waiting for the re-check to answer.',
  rule: 'Rule',
  where: 'Where',
  before: 'Before',
  after: 'After',
  affected: (n: number) => `${count(n)} ${n === 1 ? 'page' : 'pages'} affected`,
  stillAffected: (n: number) => `${count(n)} ${n === 1 ? 'page' : 'pages'} still affected`,
  noneStill: 'No affected page still shows it',
  notAnswered: 'Waiting for the re-check',
  counts: (c: Record<PageOutcome, number>) =>
    `Retested pages: ${count(c.passed)} passed · ${count(c.failed)} failed · ${count(c.unavailable)} unavailable`,
  passed: 'Passed',
  failedList: 'Failed',
  unavailableList: 'Unavailable',
  more: (n: number) => `and ${count(n)} more`,
  template: (key: string) => `Template ${key}`,
  pagesOf: (n: number) => `${count(n)} ${n === 1 ? 'page' : 'pages'}`,
  pageGone: (status: number) => `answered ${status}`,
  notReached: 'not reached by the re-check',
  notRead: 'not read by the re-check',
  stillThere: 'still shows the problem',
  cleared: 'no longer shows the problem',
  locked: (shown: number, of: number) =>
    `Free shows ${count(shown)} proof per site, and this site has ${count(of)} proven fixes. Upgrade to Pro to see every proof.`,
  upgrade: 'See plans',
  retest: 'Retest',
  retestAgain: 'Retest again',
  retestHint:
    'Retest marks the fix done and re-checks the site. The proof card then shows what the re-check found.',
  started: 'Retest started. The re-check is queued; this page shows its result when it finishes.',
  joined: 'A re-check of this site is already queued. This page shows its result when it finishes.',
  notStarted: {
    capped: 'This site has used its re-checks for today. Try again later.',
    check_running: 'A check of this site is running now. Retest again when it finishes.',
    recently_checked: 'This site was checked a moment ago. Retest again in a couple of minutes.',
    capacity: 'Re-checks are busy right now. Try again later.',
    paused: 'Checks of this site are paused.',
    removed: 'This site was removed.',
  } as Record<string, string>,
  limit:
    'Free includes 1 proof per site, and this site already has one. Upgrade to Pro for unlimited proofs.',
  refused: 'The retest could not be started. Reload the page and try again.',
} as const;

const ms = (at: string) => Date.parse(at);

const OUTCOME_OF: Record<FixResultEvent['kind'], Exclude<ProofOutcome, 'pending'>> = {
  verified: 'resolved',
  reopened: 'failed',
  unable_to_verify: 'unavailable',
};

type Defect = (p: PageResult) => boolean | null;

const fails = (p: PageResult, name: string): boolean | null =>
  p.content_failures === null ? null : (p.content_failures as readonly string[]).includes(name);

/**
 * Whether a page shows the fix's problem, from the page row alone; null when the row cannot say.
 * Types whose subject is not a page property answer null, and the page takes the fix's outcome.
 */
const DEFECT: Partial<Record<Fix['type'], Defect>> = {
  orphan_pages: (p) => p.is_orphan,
  deep_pages: (p) => (p.depth === null ? null : p.depth > 3),
  js_only_navigation: (p) => p.js_only,
  client_rendered_template: (p) =>
    p.without_js === null ? null : p.without_js.state === 'empty_shell',
  redirect_chain: (p) =>
    p.redirect === null ? null : p.redirect.hops.length > 1 || p.redirect.loop,
  canonical_mismatch: (p) =>
    p.canonical_declared === null || p.canonical_declared.url === null
      ? null
      : p.canonical_declared.url !== p.url,
  specs_as_images: (p) => fails(p, 'specs_as_text'),
  missing_author_date: (p) => fails(p, 'author_and_date'),
  quotable_opening: (p) => fails(p, 'direct_answer_150'),
  no_question_headings: (p) => fails(p, 'question_headings'),
  missing_schema_description: (p) => fails(p, 'schema_with_description'),
};

const readable = (p: PageResult) => p.status_code >= 200 && p.status_code < 300;

/** The pages the fix affected at the check that found it. */
function affectedBefore(fix: Fix, pages: readonly PageResult[]): PageResult[] {
  const inScope = fix.template_key
    ? pages.filter((p) => p.template_key === fix.template_key)
    : [...pages];
  const defect = DEFECT[fix.type];
  if (defect) {
    const hit = inScope.filter((p) => readable(p) && defect(p) === true);
    if (hit.length) return hit;
  }
  return [];
}

function outcomeOfPage(
  fix: Fix,
  later: PageResult | undefined,
  whole: ProofOutcome,
): { outcome: PageOutcome; note: string } {
  const C = FIX_PROOF_CARD_COPY;
  if (!later) return { outcome: 'unavailable', note: C.notReached };
  if (!readable(later)) return { outcome: 'unavailable', note: C.pageGone(later.status_code) };
  const defect = DEFECT[fix.type];
  const says = defect ? defect(later) : null;
  if (says === true) return { outcome: 'failed', note: C.stillThere };
  if (says === false) return { outcome: 'passed', note: C.cleared };
  // The row cannot say: the page takes the fix's own confirmed outcome, never a pass it did not earn.
  if (whole === 'resolved') return { outcome: 'passed', note: C.cleared };
  if (whole === 'failed') return { outcome: 'failed', note: C.stillThere };
  return { outcome: 'unavailable', note: C.notRead };
}

export interface ProofInputs {
  checks: readonly Check[];
  fixes: readonly Fix[];
  fix_events: readonly FixEvent[];
  page_results: readonly PageResult[];
}

/**
 * The result the card shows: the fix's last result event, unless the fix was marked done again after
 * it and by `shown`'s finish, when the card waits for that mark's re-check. An event of the check
 * that found the fix is no re-check of it unless the fix was marked.
 */
function answerOf(fix: Fix, events: readonly FixEvent[], shown: Check): FixResultEvent | null {
  const last = fixResultEvent(fix, events, shown);
  if (!last) return null;
  const marks = events.filter((e) => e.kind === 'marked_done');
  const end = ms(shown.finished_at!);
  const mark = marks.filter((e) => ms(e.at) <= end).at(-1);
  if (mark && ms(last.at) < ms(mark.at)) return null;
  if (!marks.length && last.check_id === fix.first_seen_check_id) return null;
  return last;
}

/**
 * The proof card of `fixId` on `shown`'s fix page, or null when no re-check has answered it and no
 * retest of it had been asked for by then. `earlierPages` are the page rows of the check that found
 * the fix, when the page shown is a later one; null when the page shown is that check, or they could
 * not be read. `answerPages` are those of the check that answered, when it finished after the one
 * shown (`cameAfter`); without them the card counts the pages and lists none. Times are in `zone`.
 */
export function fixProofCard(
  d: ProofInputs,
  shown: Check,
  fixId: string,
  plan: Tier,
  earlierPages: readonly PageResult[] | null,
  answerPages: readonly PageResult[] | null = null,
  zone = 'UTC',
): FixProofCardView | null {
  const fix = d.fixes.find((f) => f.id === fixId);
  if (!fix || shown.finished_at === null) return null;
  const C = FIX_PROOF_CARD_COPY;
  const end = ms(shown.finished_at);
  const events = eventsOf(d.fix_events, fixId);
  const marked = events.some((e) => e.kind === 'marked_done' && ms(e.at) <= end);
  const answered = answerOf(fix, events, shown);
  if (!marked && answered === null) return null;

  const result = answered && OUTCOME_OF[answered.kind];
  const outcome: ProofOutcome = result ?? 'pending';
  const outcomeLine = answered && result ? C[result](dayTimeZoned(answered.at, zone)) : C.pending;
  const later = answered !== null && cameAfter(answered, shown);

  const found = d.checks.find((c) => c.id === fix.first_seen_check_id) ?? null;
  const beforeRows =
    found === null
      ? []
      : found.id === shown.id
        ? d.page_results.filter((p) => p.check_id === found.id)
        : (earlierPages ?? []).filter((p) => p.check_id === found.id);
  const affected = affectedBefore(fix, beforeRows);

  // The later check's pages: those of the check that answered, when it finished after the one shown;
  // else the page shown is that check, or a later one whose own rows are the latest measurement.
  const laterRows = later ? (answerPages ?? []) : answered ? d.page_results : [];
  const laterByUrl = new Map(laterRows.map((p) => [p.url, p]));
  const pages: ProofPage[] =
    laterRows.length > 0
      ? affected
          .map((p) => ({ url: p.url, ...outcomeOfPage(fix, laterByUrl.get(p.url), outcome) }))
          .sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0))
      : [];
  const counts: Record<PageOutcome, number> = { passed: 0, failed: 0, unavailable: 0 };
  for (const p of pages) counts[p.outcome] += 1;
  // Pages the rows cannot name are still counted, from the fix's own affected count and outcome,
  // so a card never shows fewer pages than the fix affected.
  if (answered && pages.length === 0 && fix.affected_pages > 0) {
    const k = outcome === 'resolved' ? 'passed' : outcome === 'failed' ? 'failed' : 'unavailable';
    counts[k] = fix.affected_pages;
  }

  const listed: ProofPage[] = [];
  for (const p of pages) if (listed.length < PROOF_PAGE_LIMIT) listed.push(p);

  let locked: FixProofCardView['locked'] = null;
  const allowed = GATES[plan].fixProofs;
  if (outcome === 'resolved' && allowed !== 'all') {
    // Counted when the proof came, which on an earlier check's page is after that check.
    const at = answered && later ? { ...shown, finished_at: answered.at } : shown;
    const proven = provenAt(d as unknown as Parameters<typeof provenAt>[0], at);
    const shownProofs = new Set<string>();
    for (const id of proven) if (shownProofs.size < allowed) shownProofs.add(id);
    if (proven.includes(fixId) && !shownProofs.has(fixId)) {
      locked = {
        line: C.locked(allowed, proven.length),
        action: { label: C.upgrade, href: '/pricing' },
      };
    }
  }

  // The page's "Pages affected" is the fix's stored count, so the card says the same one. A fix found
  // again was counted anew by the re-check: its "before" is then the pages of the check that found it.
  const beforeCount =
    outcome === 'failed' ? affected.length || fix.affected_pages : fix.affected_pages;
  return {
    fixId,
    title: C.title,
    outcome,
    outcomeLine,
    rule: fix.title,
    where:
      affected.length === 1
        ? affected[0]!.url
        : fix.template_key
          ? C.template(fix.template_key)
          : C.pagesOf(fix.affected_pages),
    before: {
      at: found?.finished_at ? dayTimeZoned(found.finished_at, zone) : '',
      value: C.affected(beforeCount),
    },
    after: answered
      ? {
          at: dayTimeZoned(answered.at, zone),
          value:
            outcome === 'resolved'
              ? C.noneStill
              : outcome === 'failed'
                ? C.stillAffected(fix.affected_pages)
                : C.notRead,
        }
      : null,
    counts,
    pages: listed,
    more: pages.length - listed.length,
    locked,
  };
}

/** What the proof card will compare, shown on an open fix no re-check has answered. */
export interface FixProofPreviewView {
  rule: string;
  where: string;
  before: { at: string; value: string };
}

/** The proof preview of `fixId` on `shown`'s fix page: the rule, where, and the count to beat. */
export function fixProofPreview(
  d: Pick<ProofInputs, 'fixes'>,
  shown: Check,
  fixId: string,
  zone = 'UTC',
): FixProofPreviewView | null {
  const fix = d.fixes.find((f) => f.id === fixId);
  if (!fix || shown.finished_at === null) return null;
  const C = FIX_PROOF_CARD_COPY;
  return {
    rule: fix.title,
    where: fix.template_key ? C.template(fix.template_key) : C.pagesOf(fix.affected_pages),
    before: { at: dayTimeZoned(shown.finished_at, zone), value: C.affected(fix.affected_pages) },
  };
}

/** The card's lines, for the share report's proof document, which holds strings only. */
export function proofCardLines(card: FixProofCardView): string[] {
  const C = FIX_PROOF_CARD_COPY;
  const lines = [
    card.outcomeLine,
    `${C.rule}: ${card.rule}`,
    `${C.where}: ${card.where}`,
    `${C.before}${card.before.at ? ` (${card.before.at})` : ''}: ${card.before.value}`,
  ];
  if (card.after) lines.push(`${C.after} (${card.after.at}): ${card.after.value}`);
  if (card.after) lines.push(C.counts(card.counts));
  const names = { passed: C.passed, failed: C.failedList, unavailable: C.unavailableList };
  for (const k of ['passed', 'failed', 'unavailable'] as const) {
    for (const p of card.pages) {
      if (p.outcome === k) lines.push(`${names[k]}: ${p.url} · ${p.note}`);
    }
  }
  if (card.more > 0) lines.push(C.more(card.more));
  return lines;
}
