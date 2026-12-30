/**
 * The words the monitoring status adds on the dashboard and the site page (issue #696). Its three
 * sentences are the Timeline's own (`TIMELINE_COPY.status`).
 */
export const MONITORING_STATUS_COPY = {
  title: 'Has anything changed today?',
  columns: { site: 'Site', today: 'Today' },
  /** Said when the read failed: it does not say the site is unchanged. */
  unread: 'Today’s status could not be read, so we cannot say whether anything changed.',
};
