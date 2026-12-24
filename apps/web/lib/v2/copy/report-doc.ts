/**
 * The words a report document adds to what the audit's views say: its titles, the headings of its
 * sections, the labels of its tables and of a before-and-after pair. Every other string of a
 * `ReportDoc` is one a view returned (`lib/v2/reports/generate-doc.ts`); the test beside that file
 * holds each document to these two sources.
 */
export const REPORT_DOC_COPY = {
  auditTitle: 'Audit report',
  baselineTitle: 'Baseline',
  compareTitle: 'Before and after',
  fixProofTitle: 'Fix verified',

  grades: 'Grades',
  fixes: 'Open fixes, effects estimated',
  changes: 'What moved',
  notMeasuredEarlier: 'Not measured at the earlier check',

  /** The grades table. */
  gradesCaption: 'Letter, score and what each rests on',
  grade: 'Grade',
  letter: 'Letter',
  score: 'Score of 100',
  summary: 'What it rests on',
  /** What the Grade component prints in place of a letter and a score. */
  withheld: 'withheld',

  /** The crawler tables. */
  crawler: 'Crawler',
  verdict: 'Verdict',
  textRead: 'Text read',
  inTheWay: 'What is in the way',

  /** The fixes table. */
  fixesCaption: 'In the audit’s order',
  fix: 'Fix',
  pages: 'Pages',
  effect: 'Estimated effect',
  effort: 'Effort',
  kind: 'Kind',

  /** The signals table. */
  signal: 'Signal',
  status: 'Status',
  where: 'Where',

  /** The broken links and page basics section, and its tables. */
  links: 'Broken links and page basics',
  brokenLinks: 'Broken links',
  redirects: 'Redirects',
  missingPage: 'Missing page',
  linkedFrom: 'Linked from',
  requestedAs: 'Requested as',
  hops: 'Hops',
  endsAt: 'Ends at',
  page: 'Page',
  sharedText: 'Shared text',

  /** A before-and-after pair, and the facts under a change. */
  before: 'Before',
  after: 'After',
  effectOnGrades: 'Effect on the grades',
  /** A cell or a side with nothing to say. */
  none: '—',

  /** The prospect one-pager (S-540): its title, its two sections, and what to do when no fix leads. */
  onePagerTitle: 'Site summary',
  findings: 'Main findings',
  nextStep: 'Next step',
  /** A prospect has not seen the audit's pages, so the effect says its unit. */
  effectPoints: 'Estimated effect, in points',
  nextClean: 'Nothing needs fixing today. Check the site again after its next change.',
  nextNotServed:
    'Make sure the site serves its pages to visitors and crawlers, then run the audit again.',
  nextUnmeasured: 'Run the audit again to measure what this one could not.',

  /** The line every report ends with; the check's date follows it. */
  checkedWith: 'Checked with Crawlmouse',
} as const;

/** Over the one-pager's fixes: how many of the audit's fixes it lists, when it does not list each. */
export const firstFixesLine = (shown: number, total: number): string =>
  shown < total
    ? `First ${shown} of ${total} open fixes, in the audit’s order`
    : 'Open fixes, in the audit’s order';

/** The footer's line: who checked, and when (the check's date as its Result page writes it). */
export const footerLine = (checkedAt: string): string =>
  `${REPORT_DOC_COPY.checkedWith} · ${checkedAt}`;

/**
 * Sentences the audit pages carry that only a screen can act on: selecting a cell, and verifying the
 * site in Settings. The printed report leaves them out (F-126), so a reader of the PDF is not told to
 * click something on paper.
 */
export const SCREEN_ONLY = [
  'Select a cell to see the raw request and response.',
  'Verify this site in Settings and we test with the exact strings.',
] as const;
