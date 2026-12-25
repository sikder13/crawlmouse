/** The words of a kept audit's Share and Download PDF, and of the prompt a locked export opens. */
import { gateMessage } from '../agency/gates';

export const REPORT_ACTIONS_COPY = {
  share: {
    button: 'Share',
    title: 'Share this audit',
    body: 'A link shows this audit to anyone who has it. It is unlisted, and search engines are told not to index it.',
    create: 'Create a public link',
    creating: 'Creating the link…',
    ready: 'Anyone with this link can read the audit:',
    copy: 'Copy link',
    open: 'Open',
    role: 'Your seat cannot publish a link. Ask the account’s owner.',
  },
  pdf: {
    button: 'Download PDF',
    working: 'Making the PDF…',
    started: 'The PDF is downloading.',
    signedOut: 'Your session has ended. Sign in again to download the PDF.',
    role: 'Your seat cannot make reports. Ask the account’s owner.',
    capped: 'This account has made its reports for now. Try again later.',
    failed: 'The PDF could not be made. Try again.',
  },
  upgrade: {
    title: 'This export needs Pro',
    body: gateMessage('exports', 'free')!,
    /** On an audit nobody keeps: keeping it starts the trial. */
    keep: 'Keep this audit, start 14 days of Pro',
    plan: 'See the Pro plan',
  },
} as const;
