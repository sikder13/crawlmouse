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
} as const;
