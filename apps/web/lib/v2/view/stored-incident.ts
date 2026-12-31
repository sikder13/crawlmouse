/**
 * A stored incident as the incident page's view (issue #717): the reader's own account shell around
 * what the row holds, which is its site, level, times, state and five parts. The row holds no
 * robots.txt and no way it was seen, so those sections are empty and the screen leaves them out. Its
 * answers are links to the page's own confirmations (issue #721), and following one saves nothing. Who
 * was told is the messages read beside it, among its own times (issue #726). The parts can quote the
 * site and are handed on as text, as the messages' labels are.
 */
import { INCIDENTS_COPY as COPY, NOT_SENT_REASONS } from '../copy/incidents';
import { dayDateTime } from '../format';
import type {
  IncidentDelivery,
  IncidentHistory,
  StoredIncident,
  StoredIncidentRead,
} from '../monitor/incident-stored';
import { readerRole, viewAt, type AccountDataset, type Viewer } from './account';
import { accountShellView } from './account-shell';
import {
  ALERTS_LINKS,
  LEVELS,
  NEXT_STEP_ID,
  RESULTS,
  STATES,
  type AlertsLinks,
  type IncidentView,
  type LinkView,
  type PillView,
  type StepView,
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
          : COPY.storedTaken(dayDateTime(i.acknowledged_at, zone)),
    };
  if (i.close_reason === 'recovered')
    return { title: COPY.storedRecovered(host), lead: COPY.storedProven };
  return {
    title: COPY.storedClosed(host),
    lead:
      i.close_reason === 'accepted'
        ? COPY.storedIntended(dayDateTime(i.accepted_at ?? i.closed_at, zone))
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

const H = COPY.history;

/** How a message went. A bounce is stored as a failure with that reason; none is said to have arrived. */
export const DELIVERY_RESULTS: Record<IncidentDelivery['status'], PillView> = {
  pending: { state: 'unverified', label: H.results.pending },
  sent: { state: 'ok', label: H.results.sent },
  failed: { state: 'bad', label: H.results.failed },
  suppressed: { state: 'warn', label: H.results.suppressed },
};

/** Why a message was not sent, in words, or null when its reason has none: the code is never shown. */
export const notSentNote = ({
  status,
  reason,
}: Pick<IncidentDelivery, 'status' | 'reason'>): string | null =>
  status === 'suppressed' && reason !== null && Object.hasOwn(NOT_SENT_REASONS, reason)
    ? NOT_SENT_REASONS[reason]!
    : null;

/** The masked address or the channel it was stored under; a Slack label of "Slack" says it once. */
export const toWhom = ({ channel, destination_label: label }: IncidentDelivery) =>
  label === null || label === H.channels[channel]
    ? H.unnamed[channel]
    : H.to(label, H.channels[channel]);

/** The incident's own times: who answered is not named, since the row holds a seat's id and no name. */
function ownTimes(i: StoredIncident): StepView[] {
  const own = (key: string, at: string | null, what: string, result: PillView) =>
    at === null ? [] : [{ key, at, what, to: H.notAMessage, result }];
  return [
    ...own('opened', i.opened_at, H.opened, RESULTS.opened),
    ...own('acknowledged', i.acknowledged_at, H.acknowledged, {
      state: 'ok',
      label: H.results.acknowledged,
    }),
    ...own('accepted', i.accepted_at, H.accepted, { state: 'neutral', label: H.results.accepted }),
    ...own(
      'closed',
      i.closed_at,
      H.closed,
      i.close_reason === 'recovered' ? STATES.recovered : STATES.closed,
    ),
  ];
}

/**
 * The incident's times and its messages, oldest first. A message sent is placed when it was sent, and
 * any other when it was recorded: no time of a failure is stored apart from that.
 */
function steps(i: StoredIncident, history: IncidentHistory, zone: string): StepView[] {
  const messages = history.read ? [...history.deliveries].reverse() : [];
  return [
    ...ownTimes(i),
    ...messages.map((d) => ({
      key: d.id,
      at: d.sent_at ?? d.created_at,
      what: H.messages[d.message_kind],
      to: toWhom(d),
      result:
        d.status === 'failed' && d.reason === 'bounced'
          ? RESULTS.bounced
          : DELIVERY_RESULTS[d.status],
      resultNote: notSentNote(d),
    })),
  ]
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .map((s) => ({ ...s, at: dayDateTime(s.at, zone) }));
}

const stepsNote = (history: IncidentHistory): string | null =>
  !history.read ? H.unread : history.more ? H.newest(history.deliveries.length) : null;

export function storedIncidentView(
  d: AccountDataset,
  viewer: Viewer,
  { incident: i, site, history }: StoredIncidentRead,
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
        `opened ${dayDateTime(i.opened_at, zone)}`,
        ...(i.closed_at === null ? [] : [`closed ${dayDateTime(i.closed_at, zone)}`]),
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
    steps: history ? steps(i, history, zone) : [],
    stepsNote: history ? stepsNote(history) : null,
    empty: p === null ? COPY.noParts : null,
  };
}
