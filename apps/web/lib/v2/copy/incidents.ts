/**
 * The words of the incidents list, the incident page, the rules and the sent log (issue #646). Every
 * number, name and time is a parameter the view model works out.
 */
import { count, plural } from '../words';

/** The entry of `coming` that the stored rules leave out where webhooks are on for the reader. */
export const WEBHOOK_COMING = 'A webhook';

export const INCIDENTS_COPY = {
  tabs: { incidents: 'Incidents', rules: 'Rules', sent: 'Sent log' },
  levels: {
    urgent: 'Urgent',
    worthKnowing: 'Worth knowing',
    forTheRecord: 'For the record',
  },
  states: { open: 'Open', recovered: 'Recovered', closed: 'Closed' },
  results: {
    waiting: 'Waiting to confirm',
    opened: 'Opened',
    delivered: 'Delivered',
    bounced: 'Bounced',
    stillOpen: 'Still open',
  },
  /** Said on the live pages while they are drawn from the boards' fixture. */
  sample: 'Sample data. These incidents and messages are examples, not readings of your sites.',
  urgentAtOnce: 'urgent alerts are sent at once, day or night',

  // The incidents list
  openCount: (n: number) => `${count(n)} ${plural(n, 'incident is', 'incidents are')} open.`,
  noneOpen: 'No incident is open.',
  noAnswerFor: (time: string) => `The urgent one has had no answer for ${time}.`,
  noAnswerMany: (n: number) => `${count(n)} urgent ones have had no answer.`,
  toldAndQuiet: (who: string, by: string, at: string) =>
    `${who} was told by ${by} at ${at} and has not answered.`,
  openLead: 'Open an incident to see what changed and the one next step.',
  quietLead:
    'An incident opens here when a change affects what crawlers can read on a watched site.',
  openUrgent: 'Open the urgent incident',
  openNewest: 'Open the newest incident',
  onIt: 'I’m on it',
  unanswered: 'Nobody has answered',
  takenBy: (who: string, at: string) => `${who} is on it since ${at}`,
  proven: (at: string) => `Proven ${at}`,
  none: 'none',
  openIncident: 'Open the incident',
  openProof: 'Open the proof',
  openChange: 'Open the change',
  listEmpty: (days: number) => `No incident in the last ${days} days.`,
  grouping:
    'An incident groups every change with the same cause, so one problem is one line here and one message to you.',
  showing: (shown: number, all: number, days: number) =>
    `Showing ${count(shown)} of ${count(all)} in the last ${days} days.`,

  // The list of stored incidents (issue #740): what it holds, and what its limits left out.
  storedList: {
    sites: (n: number) => `${count(n)} ${plural(n, 'site', 'sites')}`,
    someone: 'Someone',
    more: (n: number) => `More than ${count(n)} incidents are open.`,
    holds: (days: number, max: number) =>
      `Open incidents are listed however old, and closed ones for ${days} days, up to ${count(max)} in all.`,
    openCut: 'Older open incidents, and any closed ones, were left out.',
    closedCut: 'Some closed in that time were left out: those that closed longest ago.',
    sitesCut: (n: number) =>
      `Only ${count(n)} of your sites were read, so incidents of the others were left out.`,
    messagesCut: (n: number) =>
      `Only the newest ${count(n)} messages were read, so “Who was told” may leave some out.`,
    /** In "Who was told" where no message was found and not all were read. */
    unknown: 'Open the incident to see',
  },

  // Controls whose routes are not built: each says that nothing was saved or sent
  sendTest: 'Send a test alert',
  testSaid: 'Nothing was sent. Test alerts are not connected yet.',
  onItSaid: 'Marked on this screen only. Your answer is not saved yet.',
  intended: 'This is intended',
  intendedSaid: 'Marked as intended on this screen only. It is not saved yet.',

  // The incident page
  back: 'All incidents',
  started: (at: string) => `It started ${at}.`,
  told: (who: string, by: string, at: string) => `${who} was told by ${by} at ${at}.`,
  unansweredYet: 'Nobody has answered yet.',
  openFix: 'Open the fix',
  partsTitle: 'What we know',
  parts: {
    changed: 'What changed',
    where: 'Where',
    cause: 'Likely cause',
    next: 'One next step',
    tested: 'What we tested',
    seen: 'How it was seen',
  },
  noParts: 'The parts of this incident are not recorded yet.',
  // A stored incident's heading and state (issue #717), from what its row holds.
  storedOpen: (host: string) => `An incident is open on ${host}.`,
  storedRecovered: (host: string) => `The incident on ${host} has recovered.`,
  storedClosed: (host: string) => `The incident on ${host} is closed.`,
  storedTaken: (at: string) => `Someone has been on it since ${at}.`,
  storedProven: 'A later read proved that the problem is gone.',
  storedIntended: (at: string) => `It was marked as intended ${at}.`,
  storedReplaced: 'Another incident took its place.',
  robotsTitle: 'robots.txt before and after',
  before: 'Before',
  after: 'After',
  added: 'Added: ',
  stepsTitle: 'Who was told, and when',
  nobody: 'Nobody',
  nobodyYet: 'Nobody yet',
  // A stored incident's history (issue #726): its own times, and the messages about it. What a message
  // is says nothing of whether it went: its result does, and "Sent" is not "Delivered".
  history: {
    opened: 'The incident opened.',
    acknowledged: 'Someone said they are on it.',
    accepted: 'Someone marked it as intended.',
    closed: 'The incident closed.',
    /** In "To whom" of the incident's own times: "Nobody" would say that nobody was told. */
    notAMessage: 'Not a message',
    messages: {
      opened: 'Alert that it opened',
      escalated: 'Alert that nobody had answered',
      recovered: 'Message that it recovered',
      reminder: 'Reminder that it is open',
    },
    channels: { email: 'email', slack: 'Slack', webhook: 'webhook' },
    /** Said for a destination with no label of its own. */
    unnamed: { email: 'An email address', slack: 'Slack', webhook: 'A webhook' },
    to: (label: string, by: string) => `${label}, by ${by}`,
    results: {
      acknowledged: 'Acknowledged',
      accepted: 'Intended',
      pending: 'Waiting',
      sent: 'Sent',
      failed: 'Failed',
      suppressed: 'Not sent',
    },
    unread:
      'The delivery history could not be read, so this list does not show who was told. Reload the page to try again.',
    newest: (n: number) => `Only the newest ${count(n)} messages are listed.`,
  },

  // The rules
  rulesTitle: (who: string, by: string) => `Urgent alerts reach ${who} at once, by ${by}.`,
  rulesLead: 'Three levels decide what interrupts you.',
  bouncedNote: (n: number, day: string) =>
    n === 1
      ? `One email bounced on ${day}, so check the address below.`
      : `${count(n)} emails bounced, the last on ${day}, so check the address below.`,
  checkEmail: 'Check the email address',
  /** Settings holds the address change notes go to (ACCOUNT_ACTIONS `emailSettings`). */
  emailHref: '/settings',
  rulesListTitle: 'What sends an alert',
  rules: {
    urgent: {
      trigger: 'A crawler loses access to watched pages, confirmed by a second read.',
      how: (by: string) => `At once, by ${by}, day or night`,
    },
    worthKnowing: {
      trigger: 'A watched page gives a crawler much less text than before.',
      how: 'In the weekly digest',
    },
    forTheRecord: {
      trigger: 'Something changed and no crawler lost access.',
      how: 'Not sent. Timeline only.',
    },
    recovered: {
      trigger: 'A later read proves that a problem you were told about is gone.',
      how: 'Once, the way the alert was sent',
      who: 'Whoever was told',
    },
  },
  comingTitle: 'Not available yet',
  coming: [
    WEBHOOK_COMING,
    'A second contact, when an urgent alert has no answer',
    'A weekly note that all is quiet',
  ],

  // The stored rules (issue #757): what is set, and not that a message arrived.
  storedRules: {
    title: (who: string) => `Urgent alerts are set to go to ${who}.`,
    differsTitle: 'Who gets urgent alerts differs between your sites.',
    differs: 'Differs by site. See the list below.',
    bySiteTitle: 'Who is told, by site',
    slack: (channel: string | null) => (channel === null ? 'Slack' : `Slack (${channel})`),
    sameWords: (name: string, n: number) => `${name} (${count(n)} addresses)`,
    noSite: 'There is no live site to send alerts about.',
    noRule: 'No alert rule is stored.',
    noRuleHow: 'No rule is stored yet',
    noChannel: 'No channel is switched on for urgent alerts.',
    noChannelHow: 'No channel is switched on',
    nobodyTitle: 'Nobody is set to get urgent alerts.',
    nobodySeenTitle: 'Nobody your seat can see is set to get urgent alerts.',
    nobodySeen: 'Nobody your seat can see',
    nobodyHow: 'Not sent to anyone listed here',
    freeTitle: 'Urgent alerts and the weekly digest are not sent on the Free plan.',
    freeLead: 'They are part of the paid plans.',
    freeHow: 'Not sent on the Free plan',
    slackOn: 'Slack is connected.',
    slackOff: 'Slack is not connected.',
    bounced: (n: number, day: string) =>
      n === 1
        ? `One email bounced on ${day}. The Sent log shows it.`
        : `${count(n)} emails bounced, the last on ${day}. The Sent log shows them.`,
    defaultsDue:
      'Some default rules are not stored yet. They are added, by email, before the next alert is sent.',
    notesOff:
      'Email about changes is switched off for this account, so no alert or digest is emailed.',
    notEveryone: 'Other people may be told too: your seat does not show everyone on the account.',
    sitesCut: (n: number) =>
      `Only ${count(n)} of your sites were read, so the others were left out.`,
    webhookHow: 'Signed webhook',
    /** Said for an account-wide webhook to a seat that covers only some of the sites. */
    webhookUnnamed: 'A webhook',
    webhookFor: (name: string, sites: string) => `${name}, for ${sites}`,
    otherSites: ['other site', 'other sites'] as const,
    webhooksCut:
      'Not every webhook and client route could be read, so the webhooks are left out of this list.',
  },

  // The sent log
  sentTitle: 'Messages sent',
  kinds: {
    alert: 'Urgent alert',
    digest: 'Weekly digest',
    recovery: 'Recovered',
    test: 'Test alert',
  },
  sentNone: 'No message has been sent yet.',
  sentAll: (n: number) =>
    n === 1 ? 'The one message sent was delivered.' : `All ${count(n)} messages were delivered.`,
  sentFailed: (failed: number, all: number) =>
    `${count(failed)} of ${count(all)} ${plural(all, 'message', 'messages')} did not arrive.`,
  lastFailed: (by: string, who: string, at: string) =>
    `The ${by} message to ${who} on ${at} bounced.`,
  sentLead: 'Alerts, digests and tests are listed here, each with its result.',
  failedNote: 'Failed, not delivered',
  sentEmpty: 'The first alert, digest or test sent is listed here with its result.',
  sentFoot: (days: number) =>
    `Every message is listed with its result, so a missed alert is visible. Kept ${days} days on Pro.`,

  // The log of stored messages (issue #747). "Sent" is not "Delivered": no arrival is stored.
  storedSent: {
    kinds: {
      opened: 'Incident opened',
      escalated: 'Incident not answered',
      recovered: 'Incident recovered',
      reminder: 'Incident still open',
      digest: 'Weekly digest',
      test: 'Test alert',
    },
    channels: { email: 'Email', slack: 'Slack', webhook: 'Webhook' },
    changed: (what: string) => `What changed: ${what}`,
    ended: (what: string) => `${what}.`,
    recorded: (at: string) => `Recorded ${at}`,
    bounced: 'The email bounced',
    title: (failed: number, all: number, more: boolean) => {
      const of = `${more ? 'the newest ' : ''}${count(all)} ${plural(all, 'message', 'messages')}`;
      return failed ? `${count(failed)} of ${of} failed.` : `None of ${of} failed.`;
    },
    lastFailed: (at: string) => `The newest one that failed was recorded ${at}.`,
    none: (days: number) => `No message in the last ${days} days.`,
    empty: (days: number) =>
      `An alert, digest or test from the last ${days} days is listed here with its result.`,
    holds: (days: number, max: number) =>
      `Messages of the last ${days} days are listed, up to ${count(max)}. “Sent” means that the message left us, not that it arrived.`,
    older: 'Alerts sent by the older alert rules are not in this log.',
    messagesCut: (n: number) => `Only the newest ${count(n)} are listed; older ones were left out.`,
    sitesCut: (n: number) =>
      `Only ${count(n)} of your sites were read, so messages about the others were left out.`,
  },
};

/** Why a message was not sent, by the reason stored with it (issue #762). Any other reason is not said. */
export const NOT_SENT_REASONS: Readonly<Record<string, string>> = {
  recovery_off: 'Recovery messages are off for this destination',
  client_not_told: 'Client alerts are off for this site',
  recipient_gone: 'Destination removed',
  webhook_switch_off: 'Switched off',
  webhook_off: 'Switched off',
};

/** The tables' names and column headers. */
export const INCIDENTS_TABLES = {
  incidents: {
    label: 'Incidents',
    columns: ['Opened', 'Level', 'What happened', 'State', 'Who was told', 'Lasted'],
  },
  steps: {
    label: INCIDENTS_COPY.stepsTitle,
    columns: ['When', 'What happened', 'To whom', 'Result'],
  },
  rules: { label: 'Alert rules', columns: ['Level', 'What triggers it', 'How it is sent', 'Who'] },
  rulesBySite: {
    label: INCIDENTS_COPY.storedRules.bySiteTitle,
    columns: ['Site', 'Urgent alerts', 'Weekly digest'],
  },
  sent: { label: 'Sent messages', columns: ['Sent', 'Message', 'To', 'By', 'Result'] },
} as const;
