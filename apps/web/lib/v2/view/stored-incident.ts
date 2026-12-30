/**
 * A stored incident as the incident page's view (issue #717): the reader's own account shell around
 * what the row holds, which is its site, level, times, state and five parts. The row holds no
 * robots.txt, no deliveries and no way it was seen, so those sections are empty and the screen leaves
 * them out. Its answers are links to the page's own confirmations (issue #721), and following one saves
 * nothing. The parts can quote the site and are handed on as text.
 */
import { INCIDENTS_COPY as COPY } from '../copy/incidents';
import type { IncidentPageRead, StoredIncident } from '../monitor/incident-state';
import { readerRole, viewAt, type AccountDataset, type Viewer } from './account';
import { accountShellView } from './account-shell';
import {
  ALERTS_LINKS,
  LEVELS,
  NEXT_STEP_ID,
  stamp,
  type AlertsLinks,
  type IncidentView,
  type LinkView,
} from './incidents';

type Said = { title: string; lead: string };

/** The state in words: who answered is not named, since the row holds a seat's id and no name. */
function said(i: StoredIncident, host: string, zone: string): Said {
  if (i.closed_at === null)
    return {
      title: COPY.storedOpen(host),
      lead:
        i.acknowledged_at === null
          ? COPY.unansweredYet
          : COPY.storedTaken(stamp(i.acknowledged_at, zone)),
    };
  if (i.close_reason === 'recovered')
    return { title: COPY.storedRecovered(host), lead: COPY.storedProven };
  return {
    title: COPY.storedClosed(host),
    lead:
      i.close_reason === 'accepted'
        ? COPY.storedIntended(stamp(i.accepted_at ?? i.closed_at, zone))
        : i.close_reason === 'superseded'
          ? COPY.storedReplaced
          : `${COPY.states.closed}.`,
  };
}

/** The answers still open to it, by the incident mails' own links: none once closed. */
function answers(i: StoredIncident, page: string): LinkView[] {
  if (i.closed_at !== null) return [];
  return [
    ...(i.acknowledged_at === null
      ? [{ label: COPY.onIt, href: `${page}?confirm=acknowledge` }]
      : []),
    { label: COPY.intended, href: `${page}?confirm=intended` },
  ];
}

export function storedIncidentView(
  d: AccountDataset,
  viewer: Viewer,
  { incident: i, site }: Pick<IncidentPageRead, 'incident' | 'site'>,
  links: AlertsLinks = ALERTS_LINKS,
): IncidentView {
  const v = viewAt(d, viewer);
  const zone = v.account.timezone;
  const p = i.five_part;
  return {
    shell: accountShellView(v, 'Alerts', { role: readerRole(v) ?? 'developer' }),
    back: { label: COPY.back, href: links.tab.incidents },
    host: site.host,
    head: {
      meta: [
        LEVELS[i.level].label,
        `opened ${stamp(i.opened_at, zone)}`,
        ...(i.closed_at === null ? [] : [`closed ${stamp(i.closed_at, zone)}`]),
      ].join(' · '),
      ...said(i, site.host, zone),
      primary:
        p !== null && i.closed_at === null
          ? { label: COPY.openFix, href: `#${NEXT_STEP_ID}` }
          : null,
      verdicts: [],
    },
    controls: [],
    answers: answers(i, links.incident(i.id)),
    parts:
      p === null
        ? []
        : [
            { key: 'changed', label: COPY.parts.changed, text: p.what_changed },
            { key: 'where', label: COPY.parts.where, text: p.where },
            { key: 'cause', label: COPY.parts.cause, text: p.likely_cause },
            { key: NEXT_STEP_ID, label: COPY.parts.next, text: p.next_step },
            { key: 'tested', label: COPY.parts.tested, text: p.what_tested },
          ],
    robots: [],
    steps: [],
    empty: p === null ? COPY.noParts : null,
  };
}
