/**
 * The Alerts page's Sent log over stored messages (issue #747): the reader's own account shell around
 * the rows read for them, on the screen the boards' fixture is drawn on. Nothing here comes from that
 * fixture. What an incident changed can quote the site, and is handed on as text. None is said to have
 * arrived: a row stores that a message was sent, and no more.
 */
import { INCIDENTS_COPY as COPY } from '../copy/incidents';
import { dayDateTime } from '../format';
import type { DeliveryChannel, DeliveryStatus, MessageKind } from '../record/read-deliveries';
import { readerRole, viewAt, type AccountDataset, type Viewer } from './account';
import { accountShellView } from './account-shell';
import {
  ALERTS_LINKS,
  tabLinks,
  WINDOW_DAYS,
  type AlertsLinks,
  type AlertsTabView,
} from './incidents';
import { DELIVERY_RESULTS, notSentNote } from './stored-incident';

/** A stored message, its destination already masked. */
export interface SentListRow {
  id: string;
  host: string;
  kind: MessageKind;
  channel: DeliveryChannel;
  /** A masked address or a Slack channel; null when only the channel may be named. */
  to: string | null;
  status: DeliveryStatus;
  /** The code stored with a failed or suppressed message. The view words it or leaves it out. */
  reason: string | null;
  recordedAt: string;
  sentAt: string | null;
  /**
   * The incident it is about, when the caller read it on the same site: the change it opened with, and
   * its end in words ("OAI-SearchBot is allowed again"), which a recovery says instead.
   */
  incident: { id: string; changed: string | null; ended: string | null } | null;
}

export interface SentList {
  /** How many live sites were read. */
  sites: number;
  /** Newest recorded first. */
  rows: SentListRow[];
  /** What a limit left out, if anything. */
  cut: { sites: boolean; messages: boolean };
}

const S = COPY.storedSent;

function messageOf({ kind, host, incident }: SentListRow): string {
  const { changed = null, ended = null } = incident ?? {};
  const about =
    kind === 'recovered' ? ended && S.ended(ended) : changed !== null ? S.changed(changed) : null;
  return [`${S.kinds[kind]}, ${host}.`, ...(about ? [about] : [])].join(' ');
}

export function storedSentView(
  d: AccountDataset,
  viewer: Viewer,
  { sites, rows, cut }: SentList,
  max: number,
  links: AlertsLinks = ALERTS_LINKS,
): AlertsTabView {
  const v = viewAt(d, viewer);
  const zone = v.account.timezone;
  const failed = rows.filter((r) => r.status === 'failed');
  const last = failed[0];
  return {
    shell: accountShellView(v, 'Alerts', { role: readerRole(v) ?? 'developer' }),
    tabs: tabLinks('sent', links),
    test: null,
    tab: 'sent',
    head: {
      meta: COPY.storedList.sites(sites),
      title: rows.length ? S.title(failed.length, rows.length, cut.messages) : S.none(WINDOW_DAYS),
      lead: last ? S.lastFailed(dayDateTime(last.recordedAt, zone)) : COPY.sentLead,
      primary: last?.incident
        ? { label: COPY.openIncident, href: links.incident(last.incident.id) }
        : null,
      verdicts: [],
    },
    rows: rows.map((r) => ({
      key: r.id,
      // The column is headed "Sent", so any other time says what it is.
      at:
        r.sentAt === null
          ? S.recorded(dayDateTime(r.recordedAt, zone))
          : dayDateTime(r.sentAt, zone),
      message: messageOf(r),
      to: r.to ?? COPY.history.unnamed[r.channel],
      by: S.channels[r.channel],
      result: DELIVERY_RESULTS[r.status],
      resultNote: r.status === 'failed' && r.reason === 'bounced' ? S.bounced : notSentNote(r),
      verdicts: [],
    })),
    empty: S.empty(WINDOW_DAYS),
    foot: [
      S.holds(WINDOW_DAYS, max),
      S.older,
      ...(cut.messages ? [S.messagesCut(max)] : []),
      ...(cut.sites ? [S.sitesCut(sites)] : []),
    ].join(' '),
  };
}
