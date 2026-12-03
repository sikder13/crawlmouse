/** Settings › Integrations: the page's sentences. */
export const INTEGRATIONS_COPY = {
  title: 'Integrations',
  line: 'Where Crawlmouse sends alerts, besides your email.',
  slackTitle: 'Slack',
  slackOff:
    'Send each alert to a Slack channel too. In Slack, create an incoming webhook for the channel, then paste its URL here.',
  slackSoon: 'Send each alert to a Slack channel too.',
  slackSoonStored: (last4: string) =>
    `Send each alert to a Slack channel too. A Slack webhook ending in ${last4} is stored. Disconnect it to remove it.`,
  slackOn: (last4: string) =>
    `Each alert also goes to the channel this webhook was made for. Its address ends in ${last4}, and we do not show the rest.`,
  slackLocked: 'Alerts to Slack are on Pro.',
  slackLockedNotOwner: 'Alerts to Slack are on Pro, and the account’s owner can change the plan.',
  slackStored: (last4: string) =>
    `A Slack webhook ending in ${last4} is still stored. Alerts do not post to it on Free, and will again if the account returns to a paid plan. Disconnect it to remove it.`,
  help: { label: 'How to create a webhook', href: 'https://api.slack.com/messaging/webhooks' },
  connect: 'Connect Slack',
  replace: 'Replace webhook',
  disconnect: 'Disconnect',
  test: 'Send a test message',
  seePlans: 'See plans',
  field: {
    label: 'Slack webhook URL',
    placeholder: 'https://hooks.slack.com/services/…',
  },
  slackFailed: (when: string, reason: string) =>
    `The last alert to Slack, on ${when}, did not arrive. ${reason} Replace the webhook, then send a test message.`,
  lastFailed: 'last alert failed',
  connected: 'connected',
  notConnected: 'not connected',
  onPro: 'on Pro',
} as const;

/**
 * Why the last alert did not reach Slack, from the fixed code alertFn recorded (`lib/v2/monitor/slack.ts`,
 * `alerts.ts`). Slack answers a removed webhook, or one whose app was uninstalled, 404 or 403, and an
 * archived channel 410. Each sentence names the cause and never the address.
 */
export function slackFailureReason(code: string): string {
  if (code === 'slack_404' || code === 'slack_403')
    return 'Slack says this webhook no longer exists: it was removed, or its Slack app was taken out of the workspace.';
  if (code === 'slack_410') return 'Slack says the channel was archived.';
  if (code === 'slack_429') return 'Slack turned it away for posting too often.';
  if (code === 'exhausted') return 'Slack could not be reached after three tries.';
  if (code === 'network' || code === 'slack_dns' || /^slack_5\d\d$/.test(code))
    return 'Slack could not be reached.';
  if (code === 'slack_url_refused') return 'The stored address is not one Crawlmouse posts to.';
  return 'Slack refused the message.';
}

/** What a test posts: fixed, so nothing of the account or its sites reaches Slack. */
export const SLACK_TEST_TEXT =
  'Crawlmouse test message: alerts for this account will post to this channel.';
