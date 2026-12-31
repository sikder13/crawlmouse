/**
 * The Alerts page's incidents tab over stored incidents (issue #740): the reader's own account shell
 * around the rows read for them, on the screen the boards' fixture is drawn on. Nothing here comes from
 * that fixture. What a row says happened is the incident's own "What changed", which can quote the
 * site, and is handed on as text, as the messages' labels are. A row names nobody who answered: it
 * holds a seat's id and no name.
 */
import { INCIDENTS_COPY as COPY } from '../copy/incidents';
import { dayDateTime, listOf } from '../format';
import type {
  IncidentDelivery,
  StoredIncident,
  StoredIncidentList,
} from '../monitor/incident-stored';
import { readerRole, viewAt, type AccountDataset, type Viewer } from './account';
import { accountShellView } from './account-shell';
import {
  ALERTS_LINKS,
  elapsed,
  LEVELS,
  roughly,
  STATES,
  tabLinks,
  WINDOW_DAYS,
  type AlertsLinks,
  type AlertsTabView,
  type IncidentRowView,
} from './incidents';
import { DELIVERY_RESULTS, toWhom } from './stored-incident';

const S = COPY.storedList;

const what = (i: StoredIncident) => i.five_part?.what_changed ?? COPY.noParts;

const between = (from: string, to: string) => Date.parse(to) - Date.parse(from);

/** The state, with a line on who answered or how it closed. */
function stateOf(i: StoredIncident, zone: string): Pick<IncidentRowView, 'state' | 'stateNote'> {
  if (i.closed_at === null)
    return {
      state: STATES.open,
      stateNote:
        i.acknowledged_at === null
          ? COPY.unanswered
          : COPY.takenBy(S.someone, dayDateTime(i.acknowledged_at, zone)),
    };
  if (i.close_reason === 'recovered')
    return { state: STATES.recovered, stateNote: COPY.proven(dayDateTime(i.closed_at, zone)) };
  return {
    state: STATES.closed,
    stateNote: i.close_reason === 'accepted' ? COPY.history.results.accepted : COPY.storedReplaced,
  };
}

/** The best a message to one destination did, best first. */
const BEST = ['sent', 'pending', 'failed', 'suppressed'] as const;

/**
 * Each destination once, under the best result any message to it had: "Sent: o…@example.com, by email.
 * Failed: #alerts, by Slack." None is said to have arrived. With none, "yet" is for an open incident.
 */
function told(deliveries: readonly IncidentDelivery[], cut: boolean, open: boolean): string {
  if (deliveries.length === 0) return cut ? S.unknown : open ? COPY.nobodyYet : COPY.nobody;
  const seen = new Set<string>();
  return BEST.flatMap((status) => {
    const to = [...new Set(deliveries.filter((d) => d.status === status).map(toWhom))].filter(
      (name) => !seen.has(name),
    );
    to.forEach((name) => seen.add(name));
    return to.length ? [`${DELIVERY_RESULTS[status].label}: ${listOf(to)}.`] : [];
  }).join(' ');
}

export function storedAlertsView(
  d: AccountDataset,
  viewer: Viewer,
  list: StoredIncidentList,
  max: { incidents: number; messages: number },
  links: AlertsLinks = ALERTS_LINKS,
): AlertsTabView {
  const v = viewAt(d, viewer);
  const zone = v.account.timezone;
  const { rows, cut } = list;
  const open = rows.filter((r) => r.incident.closed_at === null);
  const waiting = open.filter(
    ({ incident: i }) => i.level === 'urgent' && i.acknowledged_at === null,
  );
  const lead = waiting[0];
  return {
    shell: accountShellView(v, 'Alerts', { role: readerRole(v) ?? 'developer' }),
    tabs: tabLinks('incidents', links),
    test: null,
    tab: 'incidents',
    head: {
      meta: S.sites(list.sites),
      title: cut.open
        ? S.more(max.incidents)
        : [
            open.length ? COPY.openCount(open.length) : COPY.noneOpen,
            ...(lead
              ? [
                  waiting.length === 1
                    ? COPY.noAnswerFor(roughly(between(lead.incident.opened_at, v.now)))
                    : COPY.noAnswerMany(waiting.length),
                ]
              : []),
          ].join(' '),
      lead: lead
        ? `${lead.host}: ${what(lead.incident)}`
        : open.length
          ? COPY.openLead
          : COPY.quietLead,
      primary: lead
        ? { label: COPY.openUrgent, href: links.incident(lead.incident.id) }
        : open[0]
          ? { label: COPY.openNewest, href: links.incident(open[0].incident.id) }
          : null,
      verdicts: [],
    },
    take: null,
    answer: lead
      ? { label: COPY.onIt, href: `${links.incident(lead.incident.id)}?confirm=acknowledge` }
      : null,
    rows: rows.map(({ incident: i, host, deliveries }) => ({
      key: i.id,
      opened: dayDateTime(i.opened_at, zone),
      level: LEVELS[i.level],
      host,
      what: what(i),
      ...stateOf(i, zone),
      told: told(deliveries, cut.messages, i.closed_at === null),
      lasted: elapsed(between(i.opened_at, i.closed_at ?? v.now)),
      open: { label: COPY.openIncident, href: links.incident(i.id) },
      verdicts: [],
    })),
    empty: COPY.listEmpty(WINDOW_DAYS),
    foot: [
      COPY.grouping,
      S.holds(WINDOW_DAYS, max.incidents),
      ...(cut.open ? [S.openCut] : cut.closed ? [S.closedCut] : []),
      ...(cut.sites ? [S.sitesCut(list.sites)] : []),
      ...(cut.messages ? [S.messagesCut(max.messages)] : []),
    ].join(' '),
  };
}
