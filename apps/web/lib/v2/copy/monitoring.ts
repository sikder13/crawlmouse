/** The monitoring status's words (issue #525), on the dashboard and the site page. */
import { count, plural } from '../words';
import type { AlertChannel, AlertOutcome } from '../account/last-alerts';

export const MONITORING_COPY = {
  title: 'Monitoring',
  site: 'Site',
  success: 'Last successful check',
  attempt: 'Last attempt',
  next: 'Next scheduled check',
  alert: 'Last alert',
  pages: 'Pages in last check',
  /** What no record holds: never a made-up time or a zero. */
  notKnown: 'Not known',
  noAlert: 'No alert yet',
  paused: 'Paused',
  notScheduled: 'Not scheduled',
  onDeploy: 'On each deploy',
  outcome: {
    finished: 'Finished',
    partial: 'Partial',
    failed: 'Failed',
    queued: 'Queued',
    running: 'Running',
    deferred: 'Waiting',
  },
  /** The check stopped before it read every page. */
  partial: 'partial check',
  pageCount: (n: number) => `${count(n)} ${plural(n, 'page', 'pages')}`,
  /** Beside the page count when a later check failed: whose count it is. */
  fromSuccessful: 'from the last successful check',
  channel: {
    email: { sent: 'Email sent', failed: 'Email failed', retrying: 'Email retrying' },
    slack: { sent: 'Arrived in Slack', failed: 'Slack failed', retrying: 'Slack retrying' },
  } satisfies Record<AlertChannel, Record<AlertOutcome, string>>,
  /** The mail provider took the email; nothing we store says it reached the inbox. */
  emailArrival: 'email arrival not known',
};
