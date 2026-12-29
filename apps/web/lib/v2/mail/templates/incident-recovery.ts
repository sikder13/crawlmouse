/**
 * The recovery message (S-645): one email to each recipient told about an incident, when it ends. It
 * says how long the incident lasted, from the read that opened it to the look that found it over, then
 * the five parts as they were sent. Rendered by nothing yet, and not in the preview list.
 *
 * Outside strings and links are held as in the incident alert (incident-alert.ts).
 */
import { FIVE_PARTS_COPY } from '../../monitor/five-parts';
import { oneLine } from '../escape';
import { layout } from '../layout';
import type { RenderedMail, Template } from '../types';
import { BOUNDS, pageUrl } from './alert';
import type { IncidentAlertInput } from './incident-alert';
import { INCIDENT_COPY, lastedText, partsHtml, partsText, whenText } from './incident-parts';
import { button, para, subheading } from './parts';

export interface IncidentRecoveryInput extends IncidentAlertInput {
  /** When a look found the condition over. */
  recoveredAt: string;
}

export const INCIDENT_RECOVERY_COPY = {
  subject: (host: string) => `Recovered: ${host}`,
  title: (host: string) => `Recovered on ${host}`,
  intro: (ended: string, lasted: string, from: string, to: string) =>
    `${ended}. It lasted ${lasted}, from ${from} to ${to}.`,
  why: 'You get this because you were told when this started.',
};

export const incidentRecoveryTemplate: Template<IncidentRecoveryInput> = (input): RenderedMail => {
  const title = INCIDENT_RECOVERY_COPY.title(oneLine(input.host, BOUNDS.host));
  const intro = INCIDENT_RECOVERY_COPY.intro(
    INCIDENT_COPY.ended[input.condition],
    lastedText(input.openedAt, input.recoveredAt),
    whenText(input.openedAt, input.zone),
    whenText(input.recoveredAt, input.zone),
  );
  const site = pageUrl('/sites/', input.siteId);
  return {
    subject: INCIDENT_RECOVERY_COPY.subject(oneLine(input.host, BOUNDS.subjectHost)),
    text: [
      title,
      '',
      intro,
      '',
      FIVE_PARTS_COPY.title,
      partsText(input.parts, input.source),
      '',
      `${INCIDENT_COPY.open}: ${site}`,
      '',
      INCIDENT_RECOVERY_COPY.why,
      `Unsubscribe: ${input.unsubscribeUrl}`,
    ].join('\n'),
    html: layout({
      title,
      preheader: intro,
      body: [
        para(intro),
        subheading(FIVE_PARTS_COPY.title),
        partsHtml(input.parts, input.source),
        button(site, INCIDENT_COPY.open),
      ].join(''),
      why: INCIDENT_RECOVERY_COPY.why,
      unsubscribeUrl: input.unsubscribeUrl,
    }),
  };
};
