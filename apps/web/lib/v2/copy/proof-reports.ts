/** The proof reports list and the proof report (issue #647): their fixed words. */
export const PROOF_REPORT_COPY = {
  stands: 'Where it stands',
  seo: 'Technical SEO',
  ai: 'AI readability',
  watched: 'Watched',
  notGraded: 'not graded',
  notRecorded: 'not recorded',
  chart: 'Grades over the period',
  noChart: 'One full audit was run, so there is no change to draw yet.',
  noAudit: 'No full audit was run in this period, so there is no grade to draw.',
  noGrade: 'No full audit in this period gave a grade, so there is nothing to draw.',
  /** One full audit in the period and none before it: the site's history goes as far as the plan's. */
  noEarlier: 'The site’s history holds no earlier full audit to compare with.',
  fixes: 'Fixes proven this month',
  noFixes: 'No fix was proven in this period.',
  incidents: 'Incidents and recoveries',
  noIncidents: 'No incident is recorded in this period.',
  notMeasured: 'What this report did not measure',
  crawlersNotMeasured:
    'The real crawlers’ own visits were not measured; access is from your robots.txt and from our test carrying each crawler’s name.',
  recovered: 'Recovered',
  accepted: 'Marked as intended',
  superseded: 'Replaced by another incident',
  stillOpen: 'Still open',
  /** A proven fix whose affected pages are not known: it says what was found, and gives no count. */
  found: 'Found by a full audit',
  notFound: 'Not found at the re-check',
  /** An incident stored without its five parts. */
  incidentUnsaid: 'An incident was opened, and no description of it is stored.',
  back: 'All reports',
  columns: {
    fix: 'Fix',
    before: 'Before',
    after: 'After',
    proven: 'Proven',
    started: 'Started',
    what: 'What happened',
    lasted: 'Lasted',
    state: 'State',
  },
} as const;

export const PROOF_LIST_COPY = {
  page: 'Reports',
  table: 'Reports',
  columns: {
    report: 'Report',
    site: 'Site',
    period: 'Period',
    made: 'Made',
    open: 'Open',
  },
  proof: 'Proof report',
  audit: 'Audit report',
  open: 'Open',
  pdf: 'PDF',
  make: 'Make a report now',
  every: 'Files and exports',
  foot: 'Per-client customization, your logo and your own domain are coming.',
  none: {
    title: 'No proof report has been made yet.',
    lead: 'A proof report covers a month: its grades, the fixes proven, the incidents and what was watched.',
    first: 'Your first proof report appears here after the site’s first full audit.',
    table: 'No reports yet.',
  },
} as const;
