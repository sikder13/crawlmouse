/**
 * What the incident mails share (S-645): the five parts drawn as labelled lines, the words for when
 * an urgent condition ends, and how long it lasted. The parts can quote the site, so each is made one
 * line, bounded and escaped here.
 */
import { dayDate } from '../../format';
import { fivePartLines, type FiveParts } from '../../monitor/five-parts';
import { count, plural } from '../../words';
import { html, oneLine } from '../escape';
import { C, FONT } from '../layout';
import { clockTime } from './when';

/** The most of one part a message shows, in code points. */
export const PART_SHOWN_MAX = 400;

/** The two urgent conditions: a crawler is blocked or refused, or a page lost most of its text. */
export type UrgentCondition = 'block' | 'text_loss';

export const INCIDENT_COPY = {
  /** What everyone told is promised, by condition. */
  promise: {
    block:
      'When the block ends, everyone told here gets one recovery message with how long it lasted.',
    text_loss:
      'When the text is back, everyone told here gets one recovery message with how long it lasted.',
  } satisfies Record<UrgentCondition, string>,
  ended: {
    block: 'The block ended',
    text_loss: 'The text is back',
  } satisfies Record<UrgentCondition, string>,
  open: 'Open the site',
};

/** "Fri 30 Oct at 06:02 EDT", on the account's clock. */
export const whenText = (ts: string, zone: string): string =>
  `${dayDate(ts, zone)} at ${clockTime(ts, zone)}`;

const lines = (parts: FiveParts, source: string | null) =>
  fivePartLines(parts, source).map((l) => ({ ...l, text: oneLine(l.text, PART_SHOWN_MAX) }));

/** The parts in order, each a muted label over its text, then how it was seen. */
export const partsHtml = (parts: FiveParts, source: string | null): string =>
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:4px 0 8px">${lines(
    parts,
    source,
  )
    .map(
      (l) =>
        `<tr><td class="em-ln" style="padding:10px 0;border-top:1px solid ${C.line}"><p class="em-mut" style="margin:0 0 2px;font:600 13px/1.3 ${FONT};color:${C.muted}">${html(l.label)}</p><p class="em-tx" style="margin:0;font:400 15px/1.5 ${FONT};color:${C.text};word-break:break-word">${html(l.text)}</p></td></tr>`,
    )
    .join('')}</table>`;

export const partsText = (parts: FiveParts, source: string | null): string =>
  lines(parts, source)
    .map((l) => `${l.label}: ${l.text}`)
    .join('\n');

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
