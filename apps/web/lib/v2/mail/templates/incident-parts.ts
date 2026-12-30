/**
 * What the incident mails share (S-645): the parts drawn as labelled lines, a subject that fits its
 * header, and how long an incident lasted. The parts can quote the site, so each is made one line,
 * bounded and escaped here.
 */
import { dayDate } from '../../format';
import { FIVE_PARTS_COPY, fivePartLines, type FiveParts } from '../../monitor/five-parts';
import { recoveredChange, type IncidentWhat } from '../../monitor/incident-sentence';
import { count, plural } from '../../words';
import { html, oneLine } from '../escape';
import { SUBJECT_MAX } from '../headers';
import { C, FONT } from '../layout';
import { clockTime } from './when';

/** The most of one part a message shows, in code points. */
export const PART_SHOWN_MAX = 400;

export const INCIDENT_COPY = {
  /** What everyone told is promised, by condition. */
  promise: {
    block:
      'When the block ends, everyone told here gets one recovery message with how long it lasted.',
    text_loss:
      'When the text is back, everyone told here gets one recovery message with how long it lasted.',
  } satisfies Record<IncidentWhat['condition'], string>,
  /** The digest's link to a site. */
  open: 'Open the site',
  /** The alert's and the recovery's button. */
  openIncident: 'Open the incident',
  /** The recovery's labels for the change the incident opened with. */
  was: 'What it was',
  hadChanged: 'What had changed',
};

/** "Fri 30 Oct at 06:02 EDT", on the account's clock. */
export const whenText = (ts: string, zone: string): string =>
  `${dayDate(ts, zone)} at ${clockTime(ts, zone)}`;

/** A sentence as a subject: one line, cut with an ellipsis when it is longer than a subject may be. */
export function subjectLine(sentence: string): string {
  let max = SUBJECT_MAX;
  let line = oneLine(sentence, max);
  // `oneLine` counts code points and the header counts UTF-16 units, at most two to a code point.
  while (line.length > SUBJECT_MAX) {
    max -= Math.ceil((line.length - SUBJECT_MAX) / 2);
    line = oneLine(sentence, max);
  }
  return line;
}

interface Line {
  label: string;
  text: string;
}

const shown = (lines: readonly Line[]): Line[] =>
  lines.map((l) => ({ ...l, text: oneLine(l.text, PART_SHOWN_MAX) }));

/** Each line a muted label over its text. */
const linesHtml = (lines: readonly Line[]): string =>
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:4px 0 8px">${shown(
    lines,
  )
    .map(
      (l) =>
        `<tr><td class="em-ln" style="padding:10px 0;border-top:1px solid ${C.line}"><p class="em-mut" style="margin:0 0 2px;font:600 13px/1.3 ${FONT};color:${C.muted}">${html(l.label)}</p><p class="em-tx" style="margin:0;font:400 15px/1.5 ${FONT};color:${C.text};word-break:break-word">${html(l.text)}</p></td></tr>`,
    )
    .join('')}</table>`;

const linesText = (lines: readonly Line[]): string =>
  shown(lines)
    .map((l) => `${l.label}: ${l.text}`)
    .join('\n');

/** The five parts in order, then how it was seen. */
export const partsHtml = (parts: FiveParts, source: string | null): string =>
  linesHtml(fivePartLines(parts, source));

export const partsText = (parts: FiveParts, source: string | null): string =>
  linesText(fivePartLines(parts, source));

/**
 * A recovery's lines: the state now, what it was, and where. Without a state now, what it was stands
 * alone under "What had changed".
 */
function recoveryLines(what: IncidentWhat, parts: FiveParts): Line[] {
  const { recovered, was } = recoveredChange(what, parts.what_changed);
  const { labels } = FIVE_PARTS_COPY;
  return [
    ...(recovered === null
      ? [{ label: INCIDENT_COPY.hadChanged, text: was }]
      : [
          { label: labels.what_changed, text: recovered },
          { label: INCIDENT_COPY.was, text: was },
        ]),
    { label: labels.where, text: parts.where },
  ];
}

export const recoveryPartsHtml = (what: IncidentWhat, parts: FiveParts): string =>
  linesHtml(recoveryLines(what, parts));

export const recoveryPartsText = (what: IncidentWhat, parts: FiveParts): string =>
  linesText(recoveryLines(what, parts));

const MINUTE = 60_000;

/**
 * How long an incident lasted, in its two largest units: "2 days 3 h", "3 h 12 min", "12 min", "less
 * than a minute". Elapsed time, so a clock change does not lengthen or shorten it.
 */
export function lastedText(from: string, to: string): string {
  const ms = Date.parse(to) - Date.parse(from);
  if (!(ms >= 0)) throw new RangeError('an incident ends after it opens');
  const minutes = Math.floor(ms / MINUTE);
  if (minutes === 0) return 'less than a minute';
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  const units = days
    ? [`${count(days)} ${plural(days, 'day', 'days')}`, hours ? `${hours} h` : '']
    : [hours ? `${hours} h` : '', rest ? `${rest} min` : ''];
  return units.filter(Boolean).join(' ');
}
