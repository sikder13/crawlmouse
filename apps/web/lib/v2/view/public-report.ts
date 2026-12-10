/**
 * The v2 public report (CC-29 D6, Final-Public with FACTS Part 2): what `/r/<slug>` shows of a v2
 * snapshot, made from the snapshot alone. Nothing here reads a database row; the page passes in the
 * `public_reports` row it read, and only that row's snapshot and visibility columns are used.
 *
 * Every sentence that states a count is built from the snapshot's own figures, and every crawler,
 * grade and fix comes from its arrays. A value the screen could not draw (a verdict outside the
 * vocabulary, a letter outside the scale, a grade that is withheld and also carries a letter, more
 * top fixes than fixes) throws, so the slug sweep (scripts/db/report-slug-sweep.ts) reports it.
 */
import { VerdictSchema, type Verdict } from '@crawlmouse/types/v2';
import { GATES } from '../../entitlement-v2';
import type { PublicReportRow } from '../../report-row';
import { checksPublicEnabled } from '../../auth/flags';
import { isReportGoneEitherKind, reportRobotsIndex } from '../../report-visibility';
import { dateTimeUtc, listOf, weekdayDateTimeUtc, weekdayDateUtc } from '../format';
import { TRIAL_DAYS } from '../copy/account';
import { formatPlanPrice } from '../copy/plan-price';
import { isLetter, toneOf } from '../letters';
import { isV2Snapshot, type PublicSnapshotV2 } from '../reports/snapshot';
import { count, numberWord, plural } from '../words';

export interface PublicGradeView {
  label: string;
  /** Null when withheld. */
  letter: string | null;
  score: number | null;
  withheld: boolean;
  summary: string;
  tone: 'default' | 'bad';
}

export interface PublicCrawlerView {
  ua: string;
  verdict: Verdict;
  /** "by robots.txt" for a crawler read from robots.txt and never fetched (FACTS B2); else null. */
  qualifier: string | null;
  /** "31%", or "not measured"; "100%*" for a crawler read from robots.txt, which `crawlerNote` explains. */
  text: string;
  cause: string;
}

export interface PublicFixView {
  /** "01". */
  rank: string;
  title: string;
  scope: string | null;
  points: string;
  /** "Effort: about 10 minutes"; null when the snapshot holds none for the fix. */
  effort: string | null;
}

export interface PublicReportView {
  host: string;
  /** When the check finished: "25 Oct 2026, 02:34 UTC". */
  checkedAt: string;
  /** "Audited Sun 25 Oct 2026, 02:34 UTC", "214 pages crawled", "13 fixes found". */
  meta: string[];
  headline: string;
  grades: PublicGradeView[];
  crawlers: PublicCrawlerView[];
  /**
   * The note under the crawler table for the crawlers read from robots.txt and never fetched, naming
   * them; null when the table holds none.
   */
  crawlerNote: string | null;
  /** The fixes Free opens; null when the check found none to show. */
  fixes: {
    heading: string;
    /** "11 more in the full audit" (FACTS A5), or null when every fix is shown. */
    more: string | null;
    rows: PublicFixView[];
  } | null;
  /** The closing question, naming as many crawlers as the table lists. */
  ownQuestion: string;
  /** "Shared by the site’s owner on Thu 12 Nov 2026.", from the mint. */
  sharedOn: string;
  /** Whether search engines are told not to index the page: the row's robots decision, not the page's. */
  unlisted: boolean;
}

/** A crawler row whose status is robots.txt was decided from that file and never fetched. */
const NOT_FETCHED = 'robots.txt';
/** FACTS B2: the public report's cause cell for Googlebot and Bingbot allowed by robots.txt. */
const SEARCH_ENGINE_CAUSE = 'verified bot, not fetched';

function gradeView(g: PublicSnapshotV2['grades'][number]): PublicGradeView {
  if (g.withheld) {
    if (g.letter !== null || g.score !== null)
      throw new Error(`grade "${g.label}" is withheld and carries a letter or a score`);
    return { ...g, tone: 'default' };
  }
  if (g.letter === null || !isLetter(g.letter) || g.score === null)
    throw new Error(`grade "${g.label}" has no letter of the scale and a score`);
  return { ...g, tone: toneOf(g.letter) };
}

const readFromRobots = (c: PublicSnapshotV2['crawlers'][number]) =>
  c.status === NOT_FETCHED && VerdictSchema.parse(c.verdict) === 'allowed';

function crawlerView(c: PublicSnapshotV2['crawlers'][number]): PublicCrawlerView {
  const verdict = VerdictSchema.parse(c.verdict);
  const byRobots = readFromRobots(c);
  return {
    ua: c.ua,
    verdict,
    qualifier: byRobots ? 'by robots.txt' : null,
    text: byRobots ? `${c.text}*` : c.text,
    cause: byRobots ? SEARCH_ENGINE_CAUSE : (c.cause ?? '—'),
  };
}

/** The starred crawlers named from the snapshot, so the note names no crawler the table does not star. */
function crawlerNote(s: PublicSnapshotV2): string | null {
  const names = s.crawlers.filter(readFromRobots).map((c) => c.ua);
  if (names.length === 0) return null;
  const one = names.length === 1;
  return `* ${listOf(names)} ${one ? 'renders' : 'render'} JavaScript and ${one ? 'is' : 'are'} allowed by robots.txt; we do not send requests in ${one ? 'its' : 'their'} name, so ${one ? 'its' : 'their'} share is what a browser renders.`;
}

function fixesView(s: PublicSnapshotV2): PublicReportView['fixes'] {
  const shown = s.topFixes.length;
  if (s.fixCount < shown)
    throw new Error(`the snapshot shows ${shown} fixes of ${s.fixCount} found`);
  if (shown === 0) return null;
  const rest = s.fixCount - shown;
  return {
    heading:
      shown === 1
        ? 'The fix with the largest estimated effect'
        : `The ${numberWord(shown)} fixes with the largest estimated effect`,
    more: rest > 0 ? `${count(rest)} more in the full audit` : null,
    rows: s.topFixes.map((f, i) => ({
      rank: String(i + 1).padStart(2, '0'),
      title: f.title,
      scope: f.scope,
      points: f.points,
      effort: f.effort ? `Effort: ${f.effort}` : null,
    })),
  };
}

export function publicReportView(
  s: PublicSnapshotV2,
  { index = false }: { index?: boolean } = {},
): PublicReportView {
  return {
    host: s.host,
    checkedAt: dateTimeUtc(s.checkedAt),
    meta: [
      `Audited ${weekdayDateTimeUtc(s.checkedAt)}`,
      `${count(s.pagesCrawled)} ${plural(s.pagesCrawled, 'page', 'pages')} crawled`,
      `${count(s.fixCount)} ${plural(s.fixCount, 'fix', 'fixes')} found`,
    ],
    headline: s.headline,
    grades: s.grades.map(gradeView),
    crawlers: s.crawlers.map(crawlerView),
    crawlerNote: crawlerNote(s),
    fixes: fixesView(s),
    ownQuestion: `Is your own site readable by these ${numberWord(s.crawlers.length)}?`,
    sharedOn: `Shared by the site’s owner on ${weekdayDateUtc(s.mintedAt)}.`,
    unlisted: !index,
  };
}

/**
 * What the v2 report route does with a row: render the v2 report, answer 404, or hand the request to
 * v1's page, which serves every row that does not hold a v2 snapshot (a missing row included).
 */
export type ReportPage =
  | { kind: 'v1' }
  | { kind: 'gone' }
  | { kind: 'v2'; view: PublicReportView; index: boolean };

export function reportPageOf(row: PublicReportRow | null): ReportPage {
  if (row === null || !isV2Snapshot(row.report_snapshot)) return { kind: 'v1' };
  if (isReportGoneEitherKind(row)) return { kind: 'gone' };
  const index = reportRobotsIndex(row);
  return { kind: 'v2', view: publicReportView(row.report_snapshot, { index }), index };
}

/** The client card's offer (D2's "Sending this to a client?"), from the plan data and the doors. */
export interface ClientOfferView {
  /** "$19 a month or $190 a year. 14 days free, no card. 5 sites, 2 seats." */
  proLine: string;
  /** Agency is not on sale yet: the card says every report today carries the Crawlmouse name. */
  agencyClosed: boolean;
}

/**
 * The card's Pro line and Agency note. The trial words follow the home page's Pro card: "free"
 * while billing is public, "of Pro" while it is not (`home-plans.ts`).
 */
export function clientOffer(doors: { billingOpen: boolean; agencyOpen: boolean }): ClientOfferView {
  const pro = GATES.pro;
  const trial = doors.billingOpen ? `${TRIAL_DAYS} days free` : `${TRIAL_DAYS} days of Pro`;
  return {
    proLine: `${formatPlanPrice('pro')} a month or ${formatPlanPrice('pro', 'year')} a year. ${trial}, no card. ${count(pro.sites)} ${plural(pro.sites, 'site', 'sites')}, ${count(pro.seats)} ${plural(pro.seats, 'seat', 'seats')}.`,
    agencyClosed: !doors.agencyOpen,
  };
}

/** The page title of a v2 report: the artboard's. */
export const publicReportTitle = (host: string) => `${host} audit — shared by Crawlmouse`;

/** The v2 OG card (`app/r/[slug]/opengraph-image.tsx`): host, the two grades, the headline. */
export interface PublicReportCard {
  host: string;
  headline: string;
  grades: { label: string; mark: string; score: string | null; tone: 'default' | 'bad' }[];
}

export function publicReportCard(s: PublicSnapshotV2): PublicReportCard {
  return {
    host: s.host,
    headline: s.headline,
    grades: s.grades
      .map(gradeView)
      .map((g) =>
        g.withheld
          ? { label: g.label, mark: 'withheld', score: null, tone: g.tone }
          : { label: g.label, mark: g.letter!, score: `${g.score} / 100`, tone: g.tone },
      ),
  };
}

/**
 * The card `/r/<slug>/opengraph-image` draws for a row: the v2 card for a live v2 report while
 * V2_CHECKS_PUBLIC is on; null for every other row, which keeps v1's card.
 */
export function reportCardOf(row: PublicReportRow | null): PublicReportCard | null {
  if (!checksPublicEnabled() || row === null || !isV2Snapshot(row.report_snapshot)) return null;
  return isReportGoneEitherKind(row) ? null : publicReportCard(row.report_snapshot);
}
