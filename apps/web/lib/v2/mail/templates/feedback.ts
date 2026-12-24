/**
 * `email.requested {template: 'feedback'}` (issue #499): a message from the account shell's Feedback
 * form, mailed to our own inbox. The message is the reader's input, so it is data in the body, as the
 * Agency Plus note is: escaped in the HTML, quoted line by line in the text part, never in the subject.
 */
import { bounded, oneLine } from '../escape';
import { layout } from '../layout';
import type { Template } from '../types';
import { EMAIL_MAX, NOTE_MAX } from './agency-plus-contact';
import { para, pre } from './parts';

export interface FeedbackInput {
  /** The address of the account that sent it, from its session. */
  email: string;
  /** The message, under its "Kind:" line when one was chosen (app/api/feedback/route.ts). */
  note: string | null;
}

const SUBJECT = 'Feedback from a signed-in reader';
const LEAD = 'Someone sent the Feedback form in their account.';

export const feedback: Template<FeedbackInput> = ({ email, note }) => {
  const from = `Account email: ${oneLine(email, EMAIL_MAX)}`;
  const lines = bounded((note ?? '').replace(/\r\n?/g, '\n'), NOTE_MAX)
    .split('\n')
    .map((l) => l.trimEnd());
  return {
    subject: SUBJECT,
    text: [LEAD, '', from, 'Message:', ...lines.map((l) => (l === '' ? '>' : `> ${l}`))].join('\n'),
    html: layout({
      title: SUBJECT,
      body: [para(LEAD), para(from), para('Message:'), pre(lines.join('\n'))].join(''),
      why: 'Sent once for each message the Feedback form records.',
    }),
  };
};
