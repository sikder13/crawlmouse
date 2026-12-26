/**
 * R-1: the three sections a scheduled client report opens with, after its title: a plain-language
 * summary, the fixes a re-check verified since the last report, and the trend of the site's grades.
 * They are read from the records of the check the report covers, and of the check the last sent
 * report ended on when the row names one (`write_client_report` puts it first in
 * `covers_check_ids`). Nothing new is stored: the sections are part of the report's `ReportDoc`, so
 * the share page, the PDF and the mail show the same snapshot.
 *
 * The summary follows S-10's honesty rules (lib/v2/copy/ticket.ts): a grade that was not measured is
 * called not measured, the coverage line is the crawl's own counts, and the summary closes with
 * `TICKET_COPY.NOT_MEASURED`. A fix is listed only when a check in the window recorded a `verified`
 * event for it and no later `reopened` event stands at the report's check; a fix only marked done is
 * not listed.
 */
import { instant, type Check, type Fix } from '@crawlmouse/types/v2';
import { TICKET_COPY, TICKET_TEMPLATES } from '../copy/ticket';
import { fixesAsOf, findCheck, type ViewDataset } from '../dataset-lookups';
import { dateTimeUtc } from '../format';
import { coverageLine } from '../view/ticket';
import { count, plural } from '../words';
import type { SectionKey } from './client-report-options';
import type { DocSection, ReportDoc } from './generate';

/** The most checks the trend shows. */
export const TREND_CHECKS = 6;

export const CLIENT_REPORT_COPY = {
  summary: 'Summary',
  fixesShipped: 'Fixes shipped since the last report',
  trend: 'Grade trend',

  noFixes: 'No fixes were verified since the last report.',
  noEarlierReport:
    'There is no earlier report to count from. Fixes verified after this report are listed in the next one.',
  fixesCaption: 'Each confirmed by a re-check',
  fix: 'Fix',
  where: 'Where',
  verified: 'Date verified',
  morePages: (url: string, more: number) =>
    `${url} and ${count(more)} more ${plural(more, 'page', 'pages')}`,

  noTrend: 'First report: no trend yet.',
  trendCaption: (n: number) => `The last ${count(n)} checks, oldest first`,
  checked: 'Checked',
  technicalSeo: 'Technical SEO',
  aiReadability: 'AI readability',
  notMeasured: 'not measured',

  grade: (letter: string, score: number) => `${letter} (${count(score)} of 100)`,
  gradeNotMeasured: 'The Technical SEO grade was not measured at this check, so no grade is given.',
  gradeFirst: (grade: string) =>
    `The Technical SEO grade is ${grade}. There is no earlier report’s grade to compare it with.`,
  gradeEarlierNotMeasured: (grade: string) =>
    `The Technical SEO grade is ${grade}. It was not measured at the last report, so no change is stated.`,
  gradeUp: (grade: string, was: string) =>
    `The Technical SEO grade is ${grade}, up from ${was} at the last report.`,
  gradeDown: (grade: string, was: string) =>
    `The Technical SEO grade is ${grade}, down from ${was} at the last report.`,
  gradeSame: (grade: string) =>
    `The Technical SEO grade is ${grade}, the same as at the last report.`,
  topProblem: (problem: string, pages: number) =>
    `The most important open problem: ${problem} (${count(pages)} ${plural(pages, 'page', 'pages')}).`,
  noProblem: 'This check found no open problems.',
  coverageNotMeasured: 'Coverage was not measured.',
} as const;

const C = CLIENT_REPORT_COPY;

type Records = Pick<ViewDataset, 'checks' | 'fixes' | 'fix_events' | 'sites'> &
  Partial<Pick<ViewDataset, 'page_results'>>;

const graded = (c: Check) => c.status === 'finished' || c.status === 'partial';

const techGrade = (c: Check): string | null =>
  c.technical_seo?.grade != null && c.technical_seo.score != null
    ? C.grade(c.technical_seo.grade, c.technical_seo.score)
    : null;

const aiGrade = (c: Check): string | null =>
  c.ai_readability && !c.ai_readability.withheld
    ? C.grade(c.ai_readability.grade, Math.round(c.ai_readability.total))
    : null;

/** The top open problem's name, in the words of its S-10 ticket where it has one. */
function problemName(fix: Fix): string {
  const template = Object.hasOwn(TICKET_TEMPLATES, fix.type) ? TICKET_TEMPLATES[fix.type] : null;
  return template ? template.title({ kind: null, example: '', passing: null }) : fix.title;
}

/** The sentence about the Technical SEO grade, and which way it moved since the earlier check. */
export function gradeSentence(now: Check, earlier: Check | null): string {
  const grade = techGrade(now);
  if (grade === null) return C.gradeNotMeasured;
  if (earlier === null) return C.gradeFirst(grade);
  const was = techGrade(earlier);
  if (was === null) return C.gradeEarlierNotMeasured(grade);
  const [a, b] = [now.technical_seo!.score!, earlier.technical_seo!.score!];
  if (a > b) return C.gradeUp(grade, was);
  if (a < b) return C.gradeDown(grade, was);
  return C.gradeSame(grade);
}

/**
 * The summary's sentences: the grade and its direction, the top open problem, the coverage, and
 * S-10's closing line that no loss was measured.
 */
export function summarySentences(d: Records, now: Check, earlier: Check | null): string[] {
  const top = fixesAsOf(d as ViewDataset, now)[0];
  const coverage =
    now.coverage === null
      ? C.coverageNotMeasured
      : coverageLine({
          crawled: now.coverage.pages_crawled,
          discovered: now.coverage.pages_discovered,
        });
  return [
    gradeSentence(now, earlier),
    top === undefined ? C.noProblem : C.topProblem(problemName(top), top.affected_pages),
    coverage,
    TICKET_COPY.NOT_MEASURED,
  ];
}

export interface ShippedFix {
  fixId: string;
  title: string;
  where: string;
  /** When the re-check verified it. */
  verifiedAt: string;
}

/**
 * Where a shipped fix is. The address of a page of its template that the verifying check read, when
 * the records hold that check's page rows; with more than one such page, the first by address and how
 * many more. Otherwise the template's pattern on the site's host, or the host's home page for a fix
 * with no template.
 */
export function whereOf(
  d: Partial<Pick<ViewDataset, 'page_results'>>,
  fix: Fix,
  verifiedBy: string,
  host: string | null,
): string {
  const key = fix.template_key;
  if (key !== null) {
    const urls = (d.page_results ?? [])
      .filter((p) => p.check_id === verifiedBy && p.template_key === key)
      .filter((p) => p.status_code >= 200 && p.status_code < 300)
      .map((p) => p.url)
      .sort();
    const [first] = urls;
    if (first !== undefined) {
      return urls.length === 1 ? first : C.morePages(first, urls.length - 1);
    }
  }
  return host === null ? C.notMeasured : `https://${host}${key ?? '/'}`;
}

/**
 * The fixes a check after `earlier` and up to `now` verified, and that still stand verified at
 * `now`'s finish; oldest verification first. A fix only marked done has no `verified` event and is
 * not listed.
 */
export function fixesVerifiedBetween(d: Records, earlier: Check, now: Check): ShippedFix[] {
  if (now.finished_at === null) return [];
  const [from, to, end] = [
    instant(earlier.queued_at),
    instant(now.queued_at),
    instant(now.finished_at),
  ];
  const inWindow = new Set(
    d.checks
      .filter((c) => c.site_id === now.site_id && graded(c))
      .filter((c) => instant(c.queued_at) > from && instant(c.queued_at) <= to)
      .map((c) => c.id),
  );
  const site = d.sites.find((s) => s.id === now.site_id);
  const shipped: ShippedFix[] = [];
  for (const fix of d.fixes.filter((f) => f.site_id === now.site_id)) {
    const measured = d.fix_events
      .filter((e) => e.fix_id === fix.id && (e.kind === 'verified' || e.kind === 'reopened'))
      .filter((e) => instant(e.at) <= end)
      .sort((a, b) => instant(a.at) - instant(b.at));
    const last = measured.at(-1);
    if (last?.kind !== 'verified' || !inWindow.has(last.check_id)) continue;
    shipped.push({
      fixId: fix.id,
      title: fix.title,
      where: whereOf(d, fix, last.check_id, site?.host ?? null),
      verifiedAt: last.at,
    });
  }
  return shipped.sort((a, b) => instant(a.verifiedAt) - instant(b.verifiedAt));
}

export interface TrendRow {
  checkId: string;
  checked: string;
  technicalSeo: string;
  aiReadability: string;
}

/** The site's graded checks up to `now`, the last `TREND_CHECKS` of them, oldest first. */
export function gradeTrend(d: Pick<ViewDataset, 'checks'>, now: Check): TrendRow[] {
  return d.checks
    .filter((c) => c.site_id === now.site_id && graded(c) && c.finished_at !== null)
    .filter((c) => instant(c.queued_at) <= instant(now.queued_at))
    .sort((a, b) => instant(a.queued_at) - instant(b.queued_at))
    .slice(-TREND_CHECKS)
    .map((c) => ({
      checkId: c.id,
      checked: dateTimeUtc(c.finished_at!),
      technicalSeo: techGrade(c) ?? C.notMeasured,
      aiReadability: aiGrade(c) ?? C.notMeasured,
    }));
}

/** The three sections, in the order the report shows them, without those of `hidden` (S-531). */
export function clientReportSections(
  d: Records,
  checkId: string,
  earlierCheckId: string | null,
  hidden: readonly SectionKey[] = [],
): DocSection[] {
  const now = findCheck(d as ViewDataset, checkId);
  const earlier = earlierCheckId === null ? null : findCheck(d as ViewDataset, earlierCheckId);
  const shipped = earlier === null ? null : fixesVerifiedBetween(d, earlier, now);
  const trend = gradeTrend(d, now);
  const sections: (DocSection & { key: SectionKey })[] = [
    {
      key: 'summary',
      heading: C.summary,
      blocks: summarySentences(d, now, earlier).map((text) => ({ type: 'text', text })),
    },
    {
      key: 'fixes',
      heading: C.fixesShipped,
      blocks:
        shipped === null
          ? [{ type: 'text', text: C.noEarlierReport }]
          : shipped.length === 0
            ? [{ type: 'text', text: C.noFixes }]
            : [
                {
                  type: 'table',
                  caption: C.fixesCaption,
                  columns: [C.fix, C.where, C.verified],
                  rows: shipped.map((f) => [f.title, f.where, dateTimeUtc(f.verifiedAt)]),
                },
              ],
    },
    {
      key: 'trend',
      heading: C.trend,
      blocks:
        trend.length <= 1
          ? [{ type: 'text', text: C.noTrend }]
          : [
              {
                type: 'table',
                caption: C.trendCaption(trend.length),
                columns: [C.checked, C.technicalSeo, C.aiReadability],
                rows: trend.map((r) => [r.checked, r.technicalSeo, r.aiReadability]),
              },
            ],
    },
  ];
  return sections
    .filter(({ key }) => !hidden.includes(key))
    .map(({ heading, blocks }) => ({ heading, blocks }));
}

/** `doc` with the client sections first, straight after its title and the lines under it. */
export function withClientSections(
  doc: ReportDoc,
  d: Records,
  checkId: string,
  earlierCheckId: string | null,
  hidden: readonly SectionKey[] = [],
): ReportDoc {
  return {
    ...doc,
    sections: [...clientReportSections(d, checkId, earlierCheckId, hidden), ...doc.sections],
  };
}

/** A table or, when it has none, the one sentence in its place. */
export interface ClientTable {
  heading: string;
  empty: string | null;
  columns: string[];
  rows: string[][];
}

/** The client sections a document holds; null for one its agency left out (S-531). */
export interface ClientSections {
  summaryHeading: string | null;
  summary: string[];
  fixes: ClientTable | null;
  trend: ClientTable | null;
}

function tableOf(section: DocSection | undefined): ClientTable | null {
  if (section === undefined) return null;
  const [block] = section.blocks;
  if (block?.type === 'text') {
    return { heading: section.heading, empty: block.text, columns: [], rows: [] };
  }
  if (block?.type === 'table') {
    return { heading: section.heading, empty: null, columns: block.columns, rows: block.rows };
  }
  return null;
}

/**
 * The client sections of a stored document, for the mail, each found by its heading; null for a
 * document that has none (one made before R-1, or one with the three left out), which the mail then
 * shows without them.
 */
export function clientSectionsOf(doc: ReportDoc): ClientSections | null {
  const at = (heading: string) => doc.sections.find((s) => s.heading === heading);
  const [summary, fixes, trend] = [at(C.summary), at(C.fixesShipped), at(C.trend)];
  if (!summary && !fixes && !trend) return null;
  const f = tableOf(fixes);
  const t = tableOf(trend);
  // A section that is there and holds neither a table nor a sentence is not one this file made.
  if ((fixes && f === null) || (trend && t === null)) return null;
  return {
    summaryHeading: summary?.heading ?? null,
    summary: (summary?.blocks ?? []).flatMap((b) => (b.type === 'text' ? [b.text] : [])),
    fixes: f,
    trend: t,
  };
}
