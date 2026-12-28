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
 * With one result there is no after: the page shows that check alone, with no change and no fixed
 * list. With none, the client reads as its site page does (`FirstCheckView`).
 */
import type { Check, Fix } from '@crawlmouse/types/v2';
import { BEFORE_AFTER_COPY as COPY } from '../copy/client-before-after';
import { fixesAsOf } from '../dataset-lookups';
import { calendarDays, dayDate, dayDateYear, hourMinuteZoned } from '../format';
import { count } from '../words';
import { readerRole, resultChecks, viewAt, type AccountDataset, type Viewer } from './account';
import { action, type ActionView } from './account-actions';
import { accountShellView, type ShellView } from './account-shell';
import type { ClientReader } from './agency-client';
import { aiEstimate, aiEstimateSentence, aiWithheldLine } from './ai-estimate';
import { aiGivenOf, aiOf, gradeText, move, seoOf, zoneOf, type GradeCell } from './checks';
import { proofHref, provenAt, standingProof } from './fix-proof-link';
import { titleAmong } from './fix-title';
import { jobsOf, unfinishedJobs } from './jobs';
import type { PillState } from './result';
import { sitePage, type FirstCheckView } from './site';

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
  open: { title: string; rows: OpenRowView[]; empty: string | null };
}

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

const pagesOf = (c: Check) => c.coverage?.pages_crawled ?? null;

const pagesText = (n: number | null) => (n === null ? COPY.measures.notRecorded : count(n));

/** Null when the reader's records hold no such site, or it is a staging copy (as `agencyClientView`). */
export function clientBeforeAfterView(
  d: AccountDataset,
  viewer: Viewer,
  siteId: string,
  { accounts, actingIn }: ClientReader = {},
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
  const heldBefore = fixesAsOf(v.d, before);
  const openNow = fixesAsOf(v.d, latest);
  const beforeIds = new Set(heldBefore.map((f) => f.id));
  const provenBefore = new Set(provenAt(v.d, before));
  const fixed = after
    ? provenAt(v.d, after)
        .filter((id) => !provenBefore.has(id))
        .map((id) => siteFixes.find((f) => f.id === id)!)
    : [];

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

  const fixedOfBefore = fixed.filter((f) => beforeIds.has(f.id)).length;
  const foundSince = openNow.filter((f) => !beforeIds.has(f.id)).length;
  const findingsChange =
    [fixedOfBefore ? M.fixed(fixedOfBefore) : null, foundSince ? M.foundSince(foundSince) : null]
      .filter(Boolean)
      .join(', ') || M.noChange;
  const [pagesWas, pagesIs] = [pagesOf(before), pagesOf(latest)];

  const aiLine = (c: Check) => {
    if (!c.ai_readability?.withheld) return null;
    const e = aiEstimate(c);
    return e ? aiEstimateSentence(e, v.tier !== 'free') : aiWithheldLine(c);
  };
  // What is the same of the two checks is said once, of both.
  const aiNotes = (): string[] => {
    const [was, is] = [aiLine(before), after ? aiLine(after) : null];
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

  const flight = v.inFlight.find((f) => f.siteId === site.id);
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
          body: COPY.one.body(when(before.finished_at!)),
          run: flight ? null : action('runCheck', COPY.one.run, { id: site.id }, { primary: true }),
        },
    measures: {
      title: after ? M.title : M.titleOne,
      beforeLabel: (after ? M.before : M.only)(when(before.finished_at!)),
      afterLabel: after ? M.after(when(after.finished_at!)) : null,
      rows: [
        grade('seo', M.seo, seoOf, seoOf, M.notGraded, crawled),
        grade('ai', M.ai, aiOf, aiGivenOf, M.withheld, crawled && tested),
        {
          key: 'findings',
          label: M.findings,
          before: count(heldBefore.length),
          after: after ? count(openNow.length) : null,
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
      title: (after ? COPY.open.title : COPY.open.titleOne)(openNow.length),
      rows: openNow.map((f) => ({
        key: f.id,
        name: nameOf(f),
        found: foundAt(f),
        status: { state: STATUS_STATE[f.status], label: COPY.open.status[f.status] },
      })),
      empty: openNow.length ? null : COPY.open.empty,
    },
  };
}
