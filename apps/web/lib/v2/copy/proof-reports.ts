/** The proof reports list and the proof report (issue #647): their fixed words. */
export const PROOF_REPORT_COPY = {
  stands: 'Where it stands',
  seo: 'Technical SEO',
  ai: 'AI readability',
  watched: 'Watched',
  notGraded: 'not graded',
  chart: 'Grades over the period',
  noChart: 'One full audit was run, so there is no change to draw yet.',
  fixes: 'Fixes proven this month',
  noFixes: 'No fix was proven in this period.',
  incidents: 'Incidents and recoveries',
  noIncidents: 'No incident was open in this period.',
  notMeasured: 'What this report did not measure',
  crawlersNotMeasured:
    'The real crawlers’ own visits were not measured; access is from your robots.txt and from our test carrying each crawler’s name.',
  recovered: 'Recovered',
  stillOpen: 'Still open',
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
    open: 'Open / PDF',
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
    table: 'No reports yet.',
  },
} as const;
