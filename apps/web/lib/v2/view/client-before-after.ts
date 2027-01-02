/**
 * A client's before-and-after page (issue #541) as data: the client's first check with a result
 * beside its latest one. It reads the stored checks, fixes and fix events, and stores nothing.
 *
 * What it says changed is what those records hold:
 *
 * - A grade's move is given when both checks graded it under one `grade_version` and the jobs that
 *   grade reads finished on both (owner rule R3, engine diff/diff.ts); otherwise "not compared", with
 *   the reason under the table. A withheld AI readability grade is shown as every screen shows it, with
 *   its estimate where it has one (`aiOf`, issue #594), and an estimate is never compared
 *   (`aiGivenOf`).
 * - A finding is fixed when its last `verified` or `reopened` event by the latest check is
 *   `verified` (`provenAt`). Marking a fix done is the owner's word, not a measurement: it stays open.
 * - A finding the first check did not hold is "first found since": when a check found it, which is
 *   not when it began. Where the two checks read different numbers of pages, a note says so.
 *
 * The open findings are listed FIXES_PER_PAGE at a time. A site with more of them than that is not read
 * whole: the records hold the page shown and the fixes a check verified, and `KnownFixes` says how
 * many each check knew of, so each count is of every finding, listed or not. Such a list can be cut
 * to one status (`?state=`), and its pages are then that status's; the heading still counts them all.
 *
 * With one result there is no after: the page shows that check alone, with no change and no fixed
 * list. With none, the client reads as its site page does (`FirstCheckView`).
 */
import { instant, type Check, type Fix } from '@crawlmouse/types/v2';
import { BEFORE_AFTER_COPY as COPY } from '../copy/client-before-after';
import { fixesAsOf } from '../dataset-lookups';
import {
  FIXES_PER_PAGE,
  fixesBefore,
  onFixPage,
  OPEN_STATES,
  pagesOf,
  pageWithin,
  type OpenState,
} from '../fix-page';
import { calendarDays, dayDate, dayDateYear, hourMinuteZoned } from '../format';
import { count } from '../words';
import { readerRole, resultChecks, viewAt, type AccountDataset, type Viewer } from './account';
import { action, OPEN_FINDINGS_ANCHOR, type ActionView } from './account-actions';
import { accountShellView, type ShellView } from './account-shell';
import type { ClientReader } from './agency-client';
import { aiEstimate, aiEstimateSentence, aiWithheldLine } from './ai-estimate';
import type { FilterLinkView } from './changes-log';
import { aiGivenOf, aiOf, gradeText, move, seoOf, zoneOf, type GradeCell } from './checks';
import { proofHref, provenAt, standingProof } from './fix-proof-link';
import { titleAmong } from './fix-title';
import { jobsOf, unfinishedJobs } from './jobs';
import type { PillState } from './result';
import { sitePage, type FirstCheckView } from './site';
import { inHeadOrder } from './under-way';

export interface MeasureRowView {
  key: 'seo' | 'ai' | 'findings' | 'pages';
  label: string;
  before: string;
  /** Null, with `change`, where the client has one result. */
  after: string | null;
  change: string | null;
}

export interface FixedRowView {
  key: string;
  name: string;
  found: string;
  verified: string;
  /** The fix's proof card, on the page of the check that verified it. */
  proof: ActionView;
}

export interface OpenRowView {
  key: string;
  name: string;
  found: string;
  status: { state: PillState; label: string };
}

export interface BeforeAfterView {
  kind: 'compared' | 'one_check';
  shell: ShellView;
  header: { title: string; line: string; back: ActionView };
  /** The card a client with one result heads with; null when there are two to compare. */
  one: { title: string; body: string; run: ActionView | null } | null;
  measures: {
    title: string;
    beforeLabel: string;
    afterLabel: string | null;
    rows: MeasureRowView[];
    /** Why something is withheld or not compared, one sentence each. */
    notes: string[];
  };
  /** Null with one result: nothing could have been verified since. */
  fixed: { title: string; rows: FixedRowView[]; empty: string | null } | null;
  open: {
    title: string;
    rows: OpenRowView[];
    empty: string | null;
    /** One link a status, on the first page of its findings; null when all of them fit one page. */
    filter: { name: string; links: FilterLinkView[] } | null;
    /** Which of the findings are listed, and the way to the others; null when they fit one page. */
    pages: {
      shown: string;
      /** First and last are given where the link beside them does not go there. */
      first: ActionView | null;
      previous: ActionView | null;
      more: ActionView | null;
      last: ActionView | null;
      jump: PageJumpView;
    } | null;
  };
}

/** The form that opens a page by its number: a GET of `action` with `page` and `fields`. */
export interface PageJumpView {
  action: string;
  page: number;
  pages: number;
  /** "of 3", after the control. */
  of: string;
  /** The rest of the query: the filter in force. */
  fields: Record<string, string>;
}

/** How many fixes the first check with a result and the latest one knew of, resolved or not. */
export interface KnownFixes {
  before: number;
  latest: number;
  /** How many open findings are in each state, where they fill more than one page. */
  states?: Readonly<Record<OpenState, number>>;
  /** With a state asked for: the findings on the page of it that is shown. */
  listed?: ReadonlySet<string>;
}

export interface BeforeAfterOptions {
  /** The page of open findings to list (`fixPageOf`). */
  page?: number;
  /** The one state to list (`openStateOf`); every state when null. */
  state?: OpenState | null;
  /** Given when the records do not hold every fix of the site; otherwise they are counted. */
  known?: KnownFixes;
}

/** The site's checks queued by the time `check` was: a fix first seen by one is known to `check`. */
export const checksKnownTo = (d: { checks: readonly Check[] }, check: Check): string[] =>
  d.checks
    .filter((c) => c.site_id === check.site_id && instant(c.queued_at) <= instant(check.queued_at))
    .map((c) => c.id);

export type BeforeAfterPageView = BeforeAfterView | { kind: 'first_check'; first: FirstCheckView };

const CLIENT_ROUTE = '/agency/clients/[siteId]';
const BEFORE_AFTER_ROUTE = `${CLIENT_ROUTE}/before-after`;

const clientLink = (route: string, siteId: string, label: string): ActionView => ({
  label,
  route,
  href: route.replace('[siteId]', encodeURIComponent(siteId)),
  method: 'get',
  fields: {},
  primary: false,
  context: null,
});

/** The link to a client's before-and-after page. */
export const beforeAfterLink = (siteId: string): ActionView =>
  clientLink(BEFORE_AFTER_ROUTE, siteId, COPY.link);

const STATUS_STATE: Record<Fix['status'], PillState> = {
  open: 'bad',
  reopened: 'bad',
  marked_done: 'unverified',
  unable_to_verify: 'unverified',
  verified_resolved: 'ok',
};

/** Two checks' dates in full: with the time where they share a day, the year where they are far apart. */
function dater(first: Check, last: Check, zone: string): (ts: string) => string {
  const days = calendarDays(first.finished_at!, last.finished_at!, zone);
  if (first !== last && days === 0)
    return (ts) => `${dayDate(ts, zone)} ${hourMinuteZoned(ts, zone)}`;
  return (ts) => (days >= 180 ? dayDateYear(ts, zone) : dayDate(ts, zone));
}

const pagesRead = (c: Check) => c.coverage?.pages_crawled ?? null;

const pagesText = (n: number | null) => (n === null ? COPY.measures.notRecorded : count(n));

/** Null when the reader's records hold no such site, or it is a staging copy (as `agencyClientView`). */
export function clientBeforeAfterView(
  d: AccountDataset,
  viewer: Viewer,
  siteId: string,
  { accounts, actingIn }: ClientReader = {},
  { page: asked = 1, state: askedState = null, known }: BeforeAfterOptions = {},
): BeforeAfterPageView | null {
  const v = viewAt(d, viewer);
  const site = v.d.sites.find((s) => s.id === siteId);
  if (!site || site.staging_of_site_id !== null) return null;
  const shell = accountShellView(v, 'Clients', {
    role: readerRole(v) ?? 'developer',
    ...(accounts ? { accounts } : {}),
    ...(actingIn ? { actingIn } : {}),
  });

  const results = resultChecks(v, site.id);
  const before = results[0];
  if (!before) {
    const page = sitePage(d, viewer, siteId);
    if (page.kind !== 'first_check') throw new Error(`Site ${site.host} has no result`);
    return { kind: 'first_check', first: { ...page.first, shell } };
  }
  const latest = results.at(-1)!;
  const after = latest === before ? null : latest;
  const when = dater(before, latest, zoneOf(v));
  const M = COPY.measures;

  // ── the findings: which each check held, and which a check verified as fixed between them ──
  const siteFixes = v.d.fixes.filter((f) => f.site_id === site.id);
  const nameOf = (f: Fix) => COPY.fixName(f.number, titleAmong(f, siteFixes));
  const foundAt = (f: Fix) =>
    when(v.d.checks.find((c) => c.id === f.first_seen_check_id)!.finished_at!);
  const knownBefore = new Set(checksKnownTo(v.d, before));
  const knownLatest = new Set(checksKnownTo(v.d, latest));
  const seenBy = (checks: ReadonlySet<string>) => (f: Fix) => checks.has(f.first_seen_check_id);
  const resolvedAt = (c: Check) => {
    const ids = new Set(provenAt(v.d, c));
    return siteFixes.filter((f) => ids.has(f.id));
  };
  const totals = known ?? {
    before: siteFixes.filter(seenBy(knownBefore)).length,
    latest: siteFixes.filter(seenBy(knownLatest)).length,
  };
  // A check holds the fixes it knew of, less those resolved by its finish (`fixesAsOf`).
  const resolvedNow = resolvedAt(latest);
  const heldBefore = totals.before - resolvedAt(before).filter(seenBy(knownBefore)).length;
  const openNow = totals.latest - resolvedNow.filter(seenBy(knownLatest)).length;
  const provenBefore = new Set(provenAt(v.d, before));
  const fixed = after
    ? provenAt(v.d, after)
        .filter((id) => !provenBefore.has(id))
        .map((id) => siteFixes.find((f) => f.id === id)!)
    : [];

  // ── the page of open findings: by rank where the records hold only some of them ──
  const paged = openNow > FIXES_PER_PAGE;
  const openAll = fixesAsOf(v.d, latest);
  const states = known
    ? known.states
    : (Object.fromEntries(
        OPEN_STATES.map((s) => [s, openAll.filter((f) => f.status === s).length]),
      ) as Record<OpenState, number>);
  // A list that fits one page has no filter, so an address that names a state lists it whole.
  const state = paged && states ? askedState : null;
  const openRead = state ? openAll.filter((f) => f.status === state) : openAll;
  const listing = state ? states![state] : openNow;
  const page = pageWithin(asked, listing);
  const openRows = known
    ? openRead.filter((f) =>
        known.listed && state ? known.listed.has(f.id) : paged ? onFixPage(f, page) : true,
      )
    : openRead.slice(fixesBefore(page), fixesBefore(page + 1));
  const route = clientLink(BEFORE_AFTER_ROUTE, site.id, '').href;
  const pageLink = (label: string, n: number): ActionView => ({
    ...clientLink(BEFORE_AFTER_ROUTE, site.id, label),
    href: `${route}?page=${n}${state ? `&state=${state}` : ''}#${OPEN_FINDINGS_ANCHOR}`,
    context: COPY.open.pagesOf,
  });
  const lastPage = pagesOf(listing);
  const left = listing - fixesBefore(page + 1);
  const pages =
    listing > FIXES_PER_PAGE && openRows.length
      ? {
          shown: COPY.open.shown(
            fixesBefore(page) + 1,
            fixesBefore(page) + openRows.length,
            listing,
          ),
          first: page > 2 ? pageLink(COPY.open.first, 1) : null,
          previous: page > 1 ? pageLink(COPY.open.previous(FIXES_PER_PAGE), page - 1) : null,
          more:
            left > 0 ? pageLink(COPY.open.more(Math.min(FIXES_PER_PAGE, left)), page + 1) : null,
          last: page < lastPage - 1 ? pageLink(COPY.open.last, lastPage) : null,
          jump: {
            action: `${route}#${OPEN_FINDINGS_ANCHOR}`,
            page,
            pages: lastPage,
            of: COPY.open.jump.of(lastPage),
            fields: state ? { state } : ({} as Record<string, string>),
          },
        }
      : null;
  const F = COPY.open.filter;
  const filter =
    paged && states
      ? {
          name: F.name,
          links: [
            { label: F.all(openNow), href: `${route}#${OPEN_FINDINGS_ANCHOR}`, current: !state },
            ...OPEN_STATES.map((s) => ({
              label: F.state(COPY.open.status[s], states[s]),
              href: `${route}?state=${s}#${OPEN_FINDINGS_ANCHOR}`,
              current: state === s,
            })),
          ],
        }
      : null;

  // ── the grades ──
  const jobs = { before: jobsOf(v.d, before), latest: jobsOf(v.d, latest) };
  const sameGrading = before.grade_version === latest.grade_version;
  const crawled = jobs.before.crawl && jobs.latest.crawl;
  const tested = jobs.before.crawler_tests && jobs.latest.crawler_tests;
  const grade = (
    key: 'seo' | 'ai',
    label: string,
    /** The grade a screen shows, and the one the check gave, which is what is compared. */
    shown: (c: Check) => GradeCell | null,
    given: (c: Check) => GradeCell | null,
    none: string,
    measured: boolean,
  ): MeasureRowView => {
    const text = (c: Check) => {
      const g = shown(c);
      return g ? gradeText(g) : none;
    };
    const [was, is] = [given(before), given(latest)];
    const comparable = was !== null && is !== null && sameGrading && measured;
    return {
      key,
      label,
      before: text(before),
      after: after ? text(latest) : null,
      change: after ? (comparable ? move(was.score, is.score) : M.notCompared) : null,
    };
  };

  const fixedOfBefore = fixed.filter(seenBy(knownBefore)).length;
  // The open findings, less those the first check knew of that are open still.
  const foundSince = openNow - (totals.before - resolvedNow.filter(seenBy(knownBefore)).length);
  const findingsChange =
    [fixedOfBefore ? M.fixed(fixedOfBefore) : null, foundSince ? M.foundSince(foundSince) : null]
      .filter(Boolean)
      .join(', ') || M.noChange;
  const [pagesWas, pagesIs] = [pagesRead(before), pagesRead(latest)];

  const aiLine = (c: Check) => {
    if (!c.ai_readability?.withheld) return null;
    const e = aiEstimate(c);
    return e ? aiEstimateSentence(e, v.tier !== 'free') : aiWithheldLine(c);
  };
  // What is the same of the two checks is said once, of both.
  const aiNotes = (): string[] => {
    const [was, is] = [aiLine(before), after ? aiLine(after) : null];
    if (!after) return was === null ? [] : [COPY.notes.aiOne(was)];
    if (was !== null && was === is) return [COPY.notes.aiBoth(was)];
    return [
      was === null ? null : COPY.notes.ai(when(before.finished_at!), was),
      is === null ? null : COPY.notes.ai(when(latest.finished_at!), is),
    ].filter((n) => n !== null);
  };
  // Two grades are shown and one of them is not the check's own: say why there is no move.
  const estimateBetween =
    [before, latest].every((c) => aiOf(c) !== null) &&
    [before, latest].some((c) => aiGivenOf(c) === null);
  const unfinishedNotes = (): string[] => {
    const [was, is] = [unfinishedJobs(jobs.before), unfinishedJobs(jobs.latest)];
    if (was.length && was.join() === is.join()) return [COPY.notes.unfinishedBoth(was)];
    return [
      was.length ? COPY.notes.unfinished(when(before.finished_at!), was) : null,
      is.length ? COPY.notes.unfinished(when(latest.finished_at!), is) : null,
    ].filter((n) => n !== null);
  };
  const notes = [
    ...aiNotes(),
    ...(after
      ? [
          estimateBetween ? COPY.notes.estimate : null,
          sameGrading ? null : COPY.notes.grading,
          ...unfinishedNotes(),
          foundSince && pagesWas !== pagesIs ? COPY.notes.pages : null,
        ]
      : []),
  ].filter((n): n is string => n !== null);

  const [flight] = inHeadOrder(v.inFlight.filter((f) => f.siteId === site.id));
  const name = site.client_name?.trim() || site.host;
  return {
    kind: after ? 'compared' : 'one_check',
    shell,
    header: {
      title: COPY.title(name),
      line: [site.host, COPY.checks(results.length), flight ? COPY.inFlight[flight.status] : null]
        .filter(Boolean)
        .join(' · '),
      back: clientLink(CLIENT_ROUTE, site.id, COPY.back),
    },
    one: after
      ? null
      : {
          title: COPY.one.title,
          body: COPY.one.body,
          run: flight ? null : action('runCheck', COPY.one.run, { id: site.id }, { primary: true }),
        },
    measures: {
      title: after ? M.title : M.titleOne(when(before.finished_at!)),
      beforeLabel: after ? M.before(when(before.finished_at!)) : M.only,
      afterLabel: after ? M.after(when(after.finished_at!)) : null,
      rows: [
        grade('seo', M.seo, seoOf, seoOf, M.notGraded, crawled),
        grade('ai', M.ai, aiOf, aiGivenOf, M.withheld, crawled && tested),
        {
          key: 'findings',
          label: M.findings,
          before: count(heldBefore),
          after: after ? count(openNow) : null,
          change: after ? findingsChange : null,
        },
        {
          key: 'pages',
          label: M.pages,
          before: pagesText(pagesWas),
          after: after ? pagesText(pagesIs) : null,
          change: !after
            ? null
            : pagesWas === null || pagesIs === null
              ? M.notCompared
              : move(pagesWas, pagesIs),
        },
      ],
      notes,
    },
    fixed: after
      ? {
          title: COPY.fixed.title(fixed.length),
          rows: fixed.map((f) => {
            const proof = standingProof(v.d, f.id, after.finished_at!)!;
            return {
              key: f.id,
              name: nameOf(f),
              found: foundAt(f),
              verified: when(proof.at),
              proof: {
                ...action('packet', COPY.fixed.proof, { checkId: proof.checkId, fixId: f.id }),
                href: proofHref(proof),
                context: COPY.fixed.proofOf(f.number),
              },
            };
          }),
          empty: fixed.length ? null : COPY.fixed.empty,
        }
      : null,
    open: {
      title: (after ? COPY.open.title : COPY.open.titleOne)(openNow),
      rows: openRows.map((f) => ({
        key: f.id,
        name: nameOf(f),
        found: foundAt(f),
        status: { state: STATUS_STATE[f.status], label: COPY.open.status[f.status] },
      })),
      empty: !openNow ? COPY.open.empty : listing ? null : F.empty,
      filter,
      pages,
    },
  };
}
