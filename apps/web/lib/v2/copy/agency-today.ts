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
  none: {
    title: 'No client site is watched yet',
    lead: 'Add a client site and its next look appears here.',
    action: 'Add a client site',
    table: 'No client sites yet.',
  },
} as const;
