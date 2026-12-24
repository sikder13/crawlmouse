/** Words of the Pro Reports page (d1/research/v2-reports.html), apart from the live page's. */
export const PRO_REPORTS_COPY = {
  proofs: {
    title: 'Proof cards',
    count: (n: number) => `${n} ${n === 1 ? 'fix' : 'fixes'} proven`,
    open: 'Open the proof',
    heading: (fix: string, host: string, title: string) => `${fix} on ${host}: ${title}.`,
    line: (marked: string | null, by: string, on: string) =>
      marked ? `Marked done ${marked}, proven by ${by} of ${on}.` : `Proven by ${by} of ${on}.`,
    before: (day: string) => `Before · ${day}`,
    after: (day: string) => `After · ${day}`,
    by: {
      weekly: 'the weekly check',
      monthly: 'the monthly check',
      on_deploy: 'the deploy check',
      fix_recheck: 'the re-check',
      manual: 'your check',
      first_audit: 'the first audit',
    },
    grade: 'Technical SEO',
  },
  publicLinks: {
    title: 'Public links',
    note: 'Free on every plan · one per site, made on the site’s page',
    goSites: 'Go to Sites',
    url: (slug: string) => `crawlmouse.com/r/${slug}`,
    firstAudit: 'first audit',
    checkOf: (day: string) => `check of ${day}`,
    made: (day: string) => `made ${day}`,
    copy: 'Copy public link',
    open: 'Open public link',
  },
  headline: {
    pdfReady: (weekday: string) => `The PDF of ${weekday}’s check is ready.`,
    madeByCheck: (cadence: string, host: string) => `The ${cadence} check made it for ${host}.`,
    madeByYou: (host: string) => `You made it for ${host}.`,
    downloadOrLink: (days: number) =>
      `Download it, or make a link that works for ${days} days without an account.`,
    inThisPdf: 'In this PDF',
    openFixes: 'Open fixes',
    eachWithSteps: 'Each with its steps',
    size: 'Size',
    none: 'No reports yet. They are made from a site’s checks.',
    noneLead:
      'Add a site. Its first check makes a public audit link you can share, and PDF reports and downloads come with Pro.',
    addSite: 'Add a site',
    canMake: 'What you can make',
    kinds: [
      { label: 'PDF audit report', value: 'per check' },
      { label: 'Compare two checks', value: '' },
      { label: 'Raw data', value: 'CSV, JSON, link map' },
      { label: 'Public audit link', value: 'free' },
    ],
    cadence: { weekly: 'weekly', monthly: 'monthly', on_deploy: 'deploy' },
  },
} as const;
