/** The Today board (issue #647, the Today board of the sprint's screens): its fixed words. */
export const TODAY_COPY = {
  page: 'Today',
  tableLabel: 'Clients today',
  columns: {
    site: 'Client site',
    result: 'Result',
    what: 'What changed',
    since: 'Since',
    told: 'Who was told',
    action: 'Action',
  },
  results: {
    changed: 'Changed',
    recovered: 'Recovered',
    not_checked: 'Not checked',
    unchanged: 'Unchanged',
  },
  everyClient: 'All clients and grades',
  foot: 'Clients are told nothing unless you turn on client alerts for that site. A missed look is shown as not checked, never as unchanged.',
  /** A look that read nothing, where the site gave no status. `at` is "06:00 EST". */
  missed: {
    refused: (at: string) => `The site refused our look at ${at}.`,
    timeout: (at: string) => `The site did not answer in time at ${at}.`,
    no_answer: (at: string) => `The site did not answer at ${at}.`,
    web_page: (at: string) => `The site answered with a web page in place of robots.txt at ${at}.`,
    no_audit: (at: string) => `The ${at} look had no finished audit to compare with.`,
    unfinished: (at: string) => `Our ${at} look did not finish.`,
  },
  /** A site no look reads now. `last` is when one last ended, or null. */
  noLook: {
    paused: (last: string | null) =>
      `This site is paused, so no look runs.${last === null ? '' : ` The last was ${last}.`}`,
    first_soon: () => 'No look yet. The first runs within the hour.',
    none_yet: () => 'No look yet.',
    stopped: (last: string | null) =>
      last === null ? 'No recent look.' : `No look has finished since ${last}.`,
  },
  noChange: 'No change recorded yet.',
  /** In the Since column, where there is no time to give. */
  noSince: 'None yet',
  neverLooked: (clients: string) => `No look has run for ${clients} yet.`,
  neverLookedLead: 'Each site shows what changed once its first look has run.',
  changedLead: 'What changed at each is in the list below.',
  /** After the newest change of a site that had others in the same day. */
  more: (n: number) => `And ${n} more in the last day.`,
  actions: {
    incident: 'Open the incident',
    change: 'Open the change',
    timeline: 'Open the timeline',
  },
  /** "Check now" on a row no look has read: what it says after the press. A refusal says the route's own. */
  look: {
    label: 'Check now',
    // A look that reads the site and finds nothing clears the row; one that fails leaves it as it is.
    started: 'Looking now. If this look finds a change, this row shows it.',
    refused: 'The look did not start. Try again in a minute.',
    noAnswer: 'We got no answer. Check your connection, then try again.',
  },
  /** Who was told, from the messages recorded as sent. */
  told: {
    nobody: 'Nobody',
    by: (channels: string) => `By ${channels}.`,
    nobodyYet: 'Nobody yet. A message is waiting to be sent.',
    failed: 'Nobody. The message failed.',
    clientOff: 'Client alerts are off.',
  },
  /** An incident whose stored parts do not say what changed. */
  incidentOpen: 'An incident is open on this site.',
  incidentOver: 'An incident on this site has ended.',
  over: (what: string) => `This has ended: ${what}`,
  none: {
    title: 'No client site is watched yet',
    lead: 'Add a client site and its next look appears here.',
    action: 'Add a client site',
    table: 'No client sites yet.',
  },
} as const;
