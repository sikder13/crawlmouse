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

/**
 * The outgoing webhook and the deploy hooks on the same page (issue #767), while
 * V2_WEBHOOKS_AND_DEPLOY_HOOKS is on for the reader.
 */
export const WEBHOOK_COPY = {
  title: 'Webhook for Zapier, Make, n8n and your own tools',
  none: 'Each alert can also be sent as data to an address you choose. Paste the address your tool gives you.',
  saved: (host: string, last4: string) =>
    `Each alert is also sent as data to an address on ${host} that ends in ${last4}. We do not show the rest.`,
  off: (host: string, last4: string) =>
    `Nothing is sent now. The stored address is on ${host} and ends in ${last4}.`,
  url: 'Webhook address',
  newUrl: 'New webhook address',
  placeholder: 'https://',
  urlHint: 'It must start with https://.',
  newUrlHint: 'Left empty, the stored address stays as it is.',
  recovery: 'Also send a message when a problem ends',
  save: 'Save webhook',
  saveChanges: 'Save changes',
  saving: 'Saving…',
  test: 'Send a test',
  testing: 'Sending…',
  turnOn: 'Turn it on',
  rotate: 'Replace signing secret',
  remove: 'Remove',
  /** Read after the label by a screen reader: Slack's card has a test of its own. */
  testContext: 'to the webhook',
  slackContext: 'to Slack',
  removeContext: 'the webhook',
  status: { none: 'Not connected', on: 'Connected', off: 'Off', failing: 'Last message failed' },
  lastDelivered: (when: string) => `Last message delivered ${when}.`,
  neverDelivered: 'No message has been delivered yet.',
  lastFailed: (status: number | null) =>
    status === null
      ? 'The last message did not arrive.'
      : `The last message did not arrive: the address answered ${status}.`,
  confirmRotate: {
    ask: 'Replace the signing secret? The one you have now stops working at once.',
    yes: 'Replace it',
  },
  confirmRemove: {
    ask: 'Remove this webhook? Alerts stop going to it, and its signing secret is deleted.',
    yes: 'Remove it',
  },
  secret: {
    label: 'Signing secret',
    what: 'the signing secret',
    note: 'Copy it now: it is not shown again. Your tool uses it to check that a message came from Crawlmouse.',
  },
  said: {
    created: 'The webhook is saved. Send a test to see it arrive.',
    changed: 'Your changes are saved.',
    rotated: 'The signing secret is replaced.',
    removed: 'The webhook is removed.',
    turnedOn: 'The webhook is on.',
    sent: 'The test was delivered.',
    waiting: 'The test is waiting to be sent. Reload this page in a minute to see how it went.',
    failed: (reason: string, retrying: boolean) =>
      `The test was not delivered. ${reason}${retrying ? ' We will try it again in a minute.' : ''}`,
  },
} as const;

/** On Free, for the owner of a webhook kept from a paid plan: nothing is sent to it. */
export const KEPT_WEBHOOK_COPY = {
  title: 'A webhook is still saved from your paid plan',
  body: (host: string, last4: string) =>
    `Alerts are not sent on Free. It is on ${host}, ending in ${last4}.`,
  remove: WEBHOOK_COPY.remove,
  removeContext: WEBHOOK_COPY.removeContext,
  confirm: {
    ask: 'Remove this webhook? Its address and its signing secret are deleted.',
    yes: WEBHOOK_COPY.confirmRemove.yes,
  },
  removed: WEBHOOK_COPY.said.removed,
} as const;

/** Why a test did not arrive, from the code the sender recorded (`lib/v2/monitor/webhook-post.ts`). */
export function webhookFailureReason(code: unknown): string {
  if (code === 'http_error') return 'The address answered with an error.';
  if (code === 'redirect') return 'The address sent us to another one, and we do not follow it.';
  if (code === 'timeout') return 'The address did not answer within ten seconds.';
  if (code === 'tls_failed') return 'The address has no valid https certificate.';
  if (code === 'dns_failed') return 'We could not find that host.';
  if (code === 'url_refused' || code === 'address_refused')
    return 'The stored address is not one we can send to. Save a new one.';
  return 'The address could not be reached.';
}

export const DEPLOY_HOOKS_COPY = {
  title: 'Deploy hook',
  body: 'Call a private address after each release. Two minutes later we read the site’s robots.txt and its watched pages. Add the address to Vercel, Netlify or a GitHub workflow.',
  /** On Free, for an address kept from a paid plan: a call to it is refused, and it can be deleted. */
  onFree:
    'Deploy hooks are on Pro. A call to an address below is refused on Free. Delete it if you no longer need it.',
  empty: 'Add a site first, then create its address here.',
  count: (n: number, of: number) => `${n} of ${of} ${of === 1 ? 'site' : 'sites'}`,
  columns: { site: 'Site', address: 'Private address', last: 'Last call' },
  never: 'never called',
  create: 'Create an address',
  creating: 'Creating…',
  rotate: 'Replace',
  remove: 'Delete',
  context: (host: string) => `the deploy hook of ${host}`,
  createContext: (host: string) => `for ${host}`,
  confirmRotate: {
    ask: 'Replace this address? The one you have now stops working at once.',
    yes: 'Replace it',
  },
  confirmRemove: {
    ask: 'Delete this address? Deploys that call it are no longer checked.',
    yes: 'Delete it',
  },
  shown: {
    what: 'the private address',
    note: 'Copy it now: it is not shown again. Anyone who has it can call it.',
  },
  said: {
    created: (host: string) => `The address for ${host} is ready.`,
    rotated: (host: string) => `The address for ${host} is replaced.`,
    removed: (host: string) => `The address for ${host} is deleted.`,
  },
} as const;

/** What both say beside their own answers. */
export const TOOLS_COPY = {
  copy: 'Copy',
  done: 'I have copied it',
  keep: 'Keep it',
  working: 'Working…',
  noAnswer:
    'We got no clear answer, so the change may not have been saved. Reload this page before you try again.',
} as const;

/** A refusal of either route in the reader's words, by its code; null for one it has no words for. */
const REFUSALS: Readonly<Record<string, string>> = {
  auth_required: 'You are signed out, so nothing was changed. Sign in and try again.',
  role_refused: 'Your role cannot change this. Ask the account’s owner.',
  scoped_seat: 'Your seat covers only some of the account’s sites, so it cannot change this.',
  upgrade_required: 'This is on Pro, so nothing was changed.',
  not_found: 'It is no longer there. Reload this page to see what is stored.',
  invalid: 'Those details could not be used. Check them and try again.',
  webhook_storage_unavailable:
    'Webhooks cannot be saved or sent right now. Nothing was changed. Try again later.',
  webhook_off: 'The webhook is off, so no test was sent. Turn it on first.',
  webhook_not_sent: 'No test was sent. Reload this page and try again.',
  no_site: 'Add a site first, then send a test.',
  rate_limited: 'An account can send ten tests a day, and today’s are used. Try again tomorrow.',
  hook_exists: 'This site already has an address. Reload this page to see it.',
  conflict: 'Someone else changed this address at the same moment. Reload this page to see it.',
  staging_site: 'A staging site has its own deploy hook, on its site page.',
  no_account: 'There is no account to change. Reload this page.',
  account_ambiguous: 'Choose an account in the menu first, then try again.',
};

export const refusalLine = (code: unknown): string =>
  (typeof code === 'string' && Object.hasOwn(REFUSALS, code) && REFUSALS[code]) ||
  TOOLS_COPY.noAnswer;
