/**
 * The recovery message (S-645): one email to each recipient told about an incident, when it ends. Its
 * heading says what recovered and how long the incident lasted, from the read that opened it to the
 * look that found it over; under it, the state now, what it was and where, and the link to the
 * incident. Rendered by the development-only preview (previews.ts); nothing sends it.
 *
 * Outside strings and links are held as in the incident alert (incident-alert.ts).
 */
import { incidentSentence } from '../../monitor/incident-sentence';
import { layout } from '../layout';
import { incidentUrl } from '../links';
import type { RenderedMail, Template } from '../types';
import type { IncidentAlertInput } from './incident-alert';
import {
  INCIDENT_COPY,
  lastedText,
  recoveryPartsHtml,
  recoveryPartsText,
  subjectLine,
} from './incident-parts';
import { button } from './parts';

export interface IncidentRecoveryInput extends Pick<
  IncidentAlertInput,
  'host' | 'incidentId' | 'what' | 'openedAt' | 'parts' | 'unsubscribeUrl'
> {
  /** When a look found the condition over. */
  recoveredAt: string;
}

export const INCIDENT_RECOVERY_COPY = {
  why: 'You get this because you were told when this started.',
};

export const incidentRecoveryTemplate: Template<IncidentRecoveryInput> = (input): RenderedMail => {
  const lasted = lastedText(input.openedAt, input.recoveredAt);
  const title = incidentSentence(input.what, input.host, lasted);
  const incident = incidentUrl(input.incidentId);
  return {
    subject: subjectLine(title),
    text: [
      title,
      '',
      recoveryPartsText(input.what, input.parts),
      '',
      `${INCIDENT_COPY.openIncident}: ${incident}`,
      '',
      INCIDENT_RECOVERY_COPY.why,
      `Unsubscribe: ${input.unsubscribeUrl}`,
    ].join('\n'),
    html: layout({
      title,
      body: [
        recoveryPartsHtml(input.what, input.parts),
        button(incident, INCIDENT_COPY.openIncident),
      ].join(''),
      why: INCIDENT_RECOVERY_COPY.why,
      unsubscribeUrl: input.unsubscribeUrl,
    }),
  };
};
