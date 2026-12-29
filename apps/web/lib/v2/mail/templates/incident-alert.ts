/**
 * The incident alert (S-645): one email to one recipient when an urgent incident opens, which is when
 * the confirm read saw it again. The five parts in order, how it was seen, and the promise of one
 * recovery message. Rendered by nothing yet, and not in the preview list.
 *
 * Outside strings (the host, the parts, the source) are made one line, bounded and escaped. The only
 * links are pages of the mail origin and the signed unsubscribe URL; the recipient is not in the
 * message.
 */
import { FIVE_PARTS_COPY, type FiveParts } from '../../monitor/five-parts';
import { oneLine } from '../escape';
import { layout } from '../layout';
import { mailUrl } from '../links';
import type { RenderedMail, Template } from '../types';
import { ALERT_COPY, BOUNDS, pageUrl } from './alert';
import {
  INCIDENT_COPY,
  partsHtml,
  partsText,
  PART_SHOWN_MAX,
  whenText,
  type UrgentCondition,
} from './incident-parts';
import { button, linkPara, para, small, subheading } from './parts';

export interface IncidentAlertInput {
  host: string;
  siteId: string;
  condition: UrgentCondition;
  /** When the confirm read opened the incident, and the account's zone to read it in. */
  openedAt: string;
  zone: string;
  parts: FiveParts;
  /** `changes.source`: how it was seen; null when the change does not say. */
  source: string | null;
  unsubscribeUrl: string;
}

export const INCIDENT_ALERT_COPY = {
  subject: (host: string) => `Urgent: ${host}`,
  title: (host: string) => `Urgent on ${host}`,
  intro: (when: string) => `A second read confirmed this on ${when}.`,
};

export const incidentAlertTemplate: Template<IncidentAlertInput> = (input): RenderedMail => {
  const title = INCIDENT_ALERT_COPY.title(oneLine(input.host, BOUNDS.host));
  const intro = INCIDENT_ALERT_COPY.intro(whenText(input.openedAt, input.zone));
  const promise = INCIDENT_COPY.promise[input.condition];
  const site = pageUrl('/sites/', input.siteId);
  const rules = mailUrl('/alerts');
  return {
    subject: INCIDENT_ALERT_COPY.subject(oneLine(input.host, BOUNDS.subjectHost)),
    text: [
      title,
      '',
      intro,
      '',
      FIVE_PARTS_COPY.title,
      partsText(input.parts, input.source),
      '',
      promise,
      '',
      `${INCIDENT_COPY.open}: ${site}`,
      `${ALERT_COPY.rules}: ${rules}`,
      '',
      ALERT_COPY.why,
      `Unsubscribe: ${input.unsubscribeUrl}`,
    ].join('\n'),
    html: layout({
      title,
      preheader: oneLine(input.parts.what_changed, PART_SHOWN_MAX),
      body: [
        para(intro),
        subheading(FIVE_PARTS_COPY.title),
        partsHtml(input.parts, input.source),
        small(promise),
        button(site, INCIDENT_COPY.open),
        linkPara(rules, ALERT_COPY.rules),
      ].join(''),
      why: ALERT_COPY.why,
      unsubscribeUrl: input.unsubscribeUrl,
    }),
  };
};
