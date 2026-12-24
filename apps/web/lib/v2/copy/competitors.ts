/** The Competitors page's words (issue #500). */
import { count, plural } from '../words';

export const COMPETITORS_COPY = {
  title: {
    named: 'Are your competitors easier to crawl and read?',
    none: 'You have not named a competitor yet',
  },
  line: {
    named: 'Each site beside the competitors named for it, from its latest stored comparison.',
    none: 'Name one for a site, and its comparison is shown here.',
  },
  named: (n: number) => `${count(n)} ${plural(n, 'competitor', 'competitors')} named`,
  comparedOn: (day: string) => `From the check on ${day}.`,
  measure: 'Measure',
  waiting: 'Not compared yet. The comparison is shown here once this competitor has been checked.',
  notInPlan: 'Not compared on your plan.',
  empty: {
    add: 'No competitor named yet. Add one in this site’s settings.',
    member:
      'No competitor named yet. An owner or account manager adds one in this site’s settings.',
    firstCheck:
      'No competitor named yet. One can be added in this site’s settings once its first check has ended.',
    plan: 'No competitor named yet. Naming one needs a paid plan.',
  },
  add: 'Add a competitor',
  change: 'Change competitors',
  openSite: 'Open the site page',
  plan: 'See your plan',
  forSite: (host: string) => `for ${host}`,
} as const;
