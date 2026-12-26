/**
 * A scheduled client report's mail (CC-31 D8, docs/specs/v2/31-agency.md §10), to a contact who
 * confirmed their address: the report's headline and the lines under it, R-1's summary, fixes shipped
 * and grade trend, the one link to the report, the attached PDF's name when one is attached, the
 * report's closing line, and the link that pauses the schedule.
 *
 * The headline, the lines, the three sections and the closing line are the report document's own
 * strings (`ReportDoc`, lib/v2/reports/generate.ts, and client-report-doc.ts), shown as given. This
 * template writes no sentence about what a check found.
 *
 * Every string from outside this file is made one line, bounded and escaped; the host is text, never
 * a link. The two links are built from tokens minted at send time, each refused unless it has its
 * token's shape. The pause link is the one the message's List-Unsubscribe header carries
 * (handlers.ts). No address is in the copy.
 */
import {
  CLIENT_REPORT_COPY,
  type ClientSections,
  type ClientTable,
} from '../../reports/client-report-doc';
import { oneLine } from '../escape';
import { layout } from '../layout';
import { reportPauseUrl, sharedReportUrl } from '../links';
import type { MailAttachment, Template } from '../types';
import {
  accountNameText,
  button,
  dataTable,
  hostText,
  para,
  small,
  smallLink,
  subheading,
} from './parts';

/** Bounds, in code points, on the document's strings a message shows. */
export const REPORT_BOUNDS = { headline: 200, line: 300, cell: 200 } as const;

/** The most fixes a message lists; the rest are counted and are in the report. */
export const MAIL_FIX_ROWS = 20;

export interface ClientReportInput {
  /** The agency's name as its owner wrote it, or null. */
  agencyName: string | null;
  /** The client site's host, as stored. */
  host: string;
  /** The report document's title. */
  headline: string;
  /** The lines under the title, in the document's order. */
  lines: readonly string[];
  /** The document's closing line. */
  footer: string;
  shareToken: string;
  pauseToken: string;
  /** R-1's sections the document holds, or null for a document that has none. */
  sections?: ClientSections | null;
  /** The report as a PDF, or null when the mail goes with the link only. */
  attachment?: MailAttachment | null;
}

const PAUSE_LABEL = 'Pause these reports';
const OPEN_LABEL = 'Open the report';
const attachedLine = (name: string) => `The report is attached as a PDF: ${name}.`;
const moreLine = (n: number) => `And ${n} more ${n === 1 ? 'fix' : 'fixes'}, listed in the report.`;

const line = (s: string) => oneLine(s, REPORT_BOUNDS.line);
const cell = (s: string) => oneLine(s, REPORT_BOUNDS.cell);

interface Shown {
  heading: string;
  empty: string | null;
  columns: string[];
  rows: string[][];
  more: number;
}

/**
 * A table as the message shows it: at most `limit` rows, the rest counted. The fixes' addresses
 * stay in the report (the link and the PDF): a message shows no address a mail client would link
 * beside the report's own.
 */
function shown(t: ClientTable, limit: number): Shown {
  const keep = t.columns.map((c) => c !== CLIENT_REPORT_COPY.where);
  const pick = (r: readonly string[]) => r.filter((_, i) => keep[i] !== false).map(cell);
  const rows = t.rows.slice(0, limit).map(pick);
  return {
    heading: line(t.heading),
    empty: t.empty === null ? null : line(t.empty),
    columns: pick(t.columns),
    rows,
    more: t.rows.length - rows.length,
  };
}

const tableText = (t: Shown): string[] => [
  '',
  t.heading,
  ...(t.empty !== null ? [t.empty] : t.rows.map((r) => r.join(' · '))),
  ...(t.more > 0 ? [moreLine(t.more)] : []),
];

const tableHtml = (t: Shown): string =>
  subheading(t.heading) +
  (t.empty !== null ? para(t.empty) : dataTable(t.columns, t.rows)) +
  (t.more > 0 ? small(moreLine(t.more)) : '');

export const clientReport: Template<ClientReportInput> = (input) => {
  const report = sharedReportUrl(input.shareToken);
  const pause = reportPauseUrl(input.pauseToken);
  const site = hostText(input.host);
  const agency = accountNameText(input.agencyName);
  const subject = agency === null ? `Report for ${site}` : `Report for ${site} from ${agency}`;
  const headline = oneLine(input.headline, REPORT_BOUNDS.headline);
  const lines = input.lines.map(line);
  const footer = line(input.footer);
  const s = input.sections ?? null;
  const summary = s === null ? [] : s.summary.map(line);
  const summaryHeading = s === null || s.summaryHeading === null ? null : line(s.summaryHeading);
  // A section the agency left out of the report (S-531) is not in its mail.
  const tables = [
    ...(s?.fixes ? [shown(s.fixes, MAIL_FIX_ROWS)] : []),
    ...(s?.trend ? [shown(s.trend, s.trend.rows.length)] : []),
  ];
  const attachment = input.attachment ?? null;
  const attached = attachment === null ? null : attachedLine(attachment.filename);
  return {
    subject,
    text: [
      headline,
      ...lines,
      ...(summaryHeading === null ? [] : ['', summaryHeading, ...summary]),
      ...tables.flatMap(tableText),
      '',
      `${OPEN_LABEL}: ${report}`,
      ...(attached === null ? [] : [attached]),
      '',
      footer,
      `${PAUSE_LABEL}: ${pause}`,
    ].join('\n'),
    html: layout({
      title: headline,
      body: [
        ...lines.map(para),
        ...(summaryHeading === null ? [] : [subheading(summaryHeading)]),
        ...summary.map(para),
        ...tables.map(tableHtml),
        button(report, OPEN_LABEL),
        ...(attached === null ? [] : [small(attached)]),
        small(footer),
        smallLink(pause, PAUSE_LABEL),
      ].join(''),
      why:
        agency === null
          ? `Sent to the address confirmed for reports about ${site}.`
          : `Sent by ${agency} to the address confirmed for reports about ${site}.`,
    }),
    ...(attachment === null ? {} : { attachments: [attachment] }),
  };
};
