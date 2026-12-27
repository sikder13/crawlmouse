/**
 * The day-2 follow-up (issue #529), to an address left on an audit two days before. `kept`: an account
 * keeps the audit, so the mail links to it. Otherwise the audit was deleted, and the mail says so and
 * offers a new one. As check-notify.ts, it is mail to an address a stranger may have typed: neutral
 * content, no grade or score, and the "didn't ask for this" line. The address is the recipient only.
 */
import { ANONYMOUS_EXPIRY_HOURS } from '../../pipeline/limits';
import { layout } from '../layout';
import { checkUrl, mailUrl } from '../links';
import type { Template } from '../types';
import { button, hostText, para, small } from './parts';

export interface FollowUpInput {
  /** The audited site's host, as stored. */
  host: string;
  checkId: string;
  kept: boolean;
  /** The signed link that stops audit email to this address. */
  unsubscribeUrl: string;
}

const IGNORE =
  "If you didn't ask for this audit, someone entered this address at crawlmouse.com. You can ignore this email.";
const STOP = 'Stop audit email to this address';

export const followUp: Template<FollowUpInput> = ({ host, checkId, kept, unsubscribeUrl }) => {
  const site = hostText(host);
  const subject = kept
    ? `Your audit of ${site}: what to fix first`
    : `Your audit of ${site} was deleted`;
  const lines = kept
    ? [
        `Two days ago you asked us for the audit of ${site}. It is saved, with its fixes listed in the order to do them.`,
        'Make the first fix, then audit the site again to see whether the grade moved.',
      ]
    : [
        `Two days ago you asked us for the audit of ${site}. Nobody kept it, and an audit nobody keeps is deleted after ${ANONYMOUS_EXPIRY_HOURS} hours.`,
        'A new audit is free. Keep it with your email this time, and its fixes stay there for you to work through.',
      ];
  const url = kept ? checkUrl(checkId) : mailUrl('/');
  const label = kept ? 'Open the audit' : 'Audit the site again';
  return {
    subject,
    text: [
      ...lines.flatMap((l) => [l, '']),
      `${label}: ${url}`,
      '',
      IGNORE,
      '',
      `${STOP}: ${unsubscribeUrl}`,
    ].join('\n'),
    html: layout({
      title: subject,
      body: [...lines.map(para), button(url, label), small(IGNORE)].join(''),
      why: 'Sent once, two days after this address was left on an audit at crawlmouse.com.',
      unsubscribeUrl,
      unsubscribeLabel: STOP,
    }),
  };
};
