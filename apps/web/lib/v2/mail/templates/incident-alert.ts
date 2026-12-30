/**
 * The incident alert (S-645): one email to one recipient when an incident opens, which for an urgent
 * one is when the confirm read saw it again. Its heading is the incident's own sentence
 * (monitor/incident-sentence.ts), then, for an urgent one only, when the second read confirmed it, the
 * five parts in order, how it was seen, and the promise of one recovery message. Rendered by the
 * development-only preview (previews.ts); nothing sends it.
 *
 * Outside strings (the host, the crawler's name, the page, the parts, the source) are made one line,
 * bounded and escaped. The only links are pages of the mail origin and the signed unsubscribe URL; the
 * recipient is not in the message. "I'm on it" and "This is intended" open the incident's page, where
 * the signed-in reader confirms the action: the links carry no token and change nothing.
 */
import { FIVE_PARTS_COPY, type FiveParts } from '../../monitor/five-parts';
import { incidentSentence, type IncidentWhat } from '../../monitor/incident-sentence';
import { CONFIRM_ACTIONS, LEVEL_LABELS, type Level } from '../../monitor/incidents';
import { oneLine } from '../escape';
import { layout } from '../layout';
import { incidentUrl, mailUrl } from '../links';
import type { RenderedMail, Template } from '../types';
import { ALERT_COPY } from './alert';
import {
  INCIDENT_COPY,
  partsHtml,
  partsText,
  PART_SHOWN_MAX,
  subjectLine,
  whenText,
} from './incident-parts';
import { button, linkPara, para, small, subheading } from './parts';

export interface IncidentAlertInput {
  host: string;
  incidentId: string;
  level: Level;
  /** The crawler that is blocked, by its display name, or the page that lost its text. */
  what: IncidentWhat;
  /**
   * When the incident opened, and the account's zone to read it in. For an urgent one that is when the
   * confirm read saw it again, and the alert says so; at the other levels the alert shows no time.
   */
  openedAt: string;
  zone: string;
  parts: FiveParts;
  /** The incident's `seen_source`: how it was seen; null when it does not say. */
  source: string | null;
  unsubscribeUrl: string;
}

export const INCIDENT_ALERT_COPY = {
  /** The sentence, with the level in front for an urgent incident only. */
  subject: (level: Level, sentence: string) =>
    level === 'urgent' ? `${LEVEL_LABELS.urgent}: ${sentence}` : sentence,
  intro: (when: string) => `A second read confirmed this on ${when}.`,
  acknowledge: 'I’m on it',
  intended: 'This is intended',
};

export const incidentAlertTemplate: Template<IncidentAlertInput> = (input): RenderedMail => {
  const title = incidentSentence(input.what, input.host);
  // Only an urgent incident gets a second read, so only its alert says one confirmed it.
  const intro =
    input.level === 'urgent'
      ? INCIDENT_ALERT_COPY.intro(whenText(input.openedAt, input.zone))
      : null;
  const promise = INCIDENT_COPY.promise[input.what.condition];
  const incident = incidentUrl(input.incidentId);
  const acknowledge = incidentUrl(input.incidentId, CONFIRM_ACTIONS.acknowledge);
  const intended = incidentUrl(input.incidentId, CONFIRM_ACTIONS.intended);
  const rules = mailUrl('/alerts');
  return {
    subject: subjectLine(INCIDENT_ALERT_COPY.subject(input.level, title)),
    text: [
      title,
      '',
      ...(intro === null ? [] : [intro, '']),
      FIVE_PARTS_COPY.title,
      partsText(input.parts, input.source),
      '',
      promise,
      '',
      `${INCIDENT_COPY.openIncident}: ${incident}`,
      `${INCIDENT_ALERT_COPY.acknowledge}: ${acknowledge}`,
      `${INCIDENT_ALERT_COPY.intended}: ${intended}`,
      `${ALERT_COPY.rules}: ${rules}`,
      '',
      ALERT_COPY.why,
      `Unsubscribe: ${input.unsubscribeUrl}`,
    ].join('\n'),
    html: layout({
      title,
      preheader: oneLine(input.parts.what_changed, PART_SHOWN_MAX),
      body: [
        intro === null ? '' : para(intro),
        subheading(FIVE_PARTS_COPY.title),
        partsHtml(input.parts, input.source),
        small(promise),
        button(incident, INCIDENT_COPY.openIncident),
        linkPara(acknowledge, INCIDENT_ALERT_COPY.acknowledge),
        linkPara(intended, INCIDENT_ALERT_COPY.intended),
        linkPara(rules, ALERT_COPY.rules),
      ].join(''),
      why: ALERT_COPY.why,
      unsubscribeUrl: input.unsubscribeUrl,
    }),
  };
};
