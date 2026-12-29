/** Per-client routing on Settings › Integrations, for an agency (issue #647): its fixed words. */
export const ROUTING_COPY = {
  page: 'Integrations',
  lead: 'Each client site can have its own Slack channel, webhook or contact, so one client’s alert never lands in another client’s channel.',
  title: 'Where each client’s alerts go',
  /** Why Change and Set up are drawn disabled: nothing stores a route yet. */
  notYet: 'A client’s route cannot be changed here yet.',
  empty: 'No client sites yet.',
  columns: {
    site: 'Client site',
    slack: 'Slack channel',
    webhook: 'Webhook',
    contact: 'Client contact',
    action: 'Action',
  },
  defaultChannel: 'your default channel',
  noWebhook: 'none',
  notTold: 'client not told',
  change: 'Change',
  setUp: 'Set up',
  channelTitle: 'Your default channel',
  test: 'Send a test',
  coming: {
    title: 'Your own domain',
    body: 'Reports and emails from your own domain and address, and a read-only API for your own dashboards.',
  },
} as const;
