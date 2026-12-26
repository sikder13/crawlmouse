/**
 * What an agency chooses about one client's report (S-531): which sections it shows, a note that
 * opens it, and a cover page. `generate-run.ts` applies the choice while it builds the document, so
 * the share page, the PDF and the mail show the one stored result.
 *
 * What a check did not measure is not one of the choices: a report always says it.
 */
import type { DocSection, ReportDoc } from './generate';

/** The sections an agency can turn off, in the order a report shows them. */
export const SECTION_KEYS = [
  'summary',
  'fixes',
  'trend',
  'grades',
  'changes',
  'access',
  'nojs',
] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];

/** The options form's box for a section: ticked, the report shows it. */
export const sectionField = (key: SectionKey) => `section_${key}`;

/**
 * The sections of every client report. `changes` is only in a report with an earlier one to compare
 * with, and `access` and `nojs` only in one without, so one of these four stays on.
 */
export const ALWAYS_MADE: readonly SectionKey[] = ['summary', 'fixes', 'trend', 'grades'];

/** Bounds in code points, as the tables' CHECKs count them. */
export const NOTE_MAX = 1000;
export const TEMPLATE_NAME_MAX = 60;

/** The most templates an account keeps; saving under a name in use replaces that template. */
export const TEMPLATES_MAX = 50;

export interface ClientReportOptions {
  /** The sections left out; a section added to the reports later is shown until it is turned off. */
  hidden: SectionKey[];
  introNote: string | null;
  coverPage: boolean;
}

export const DEFAULT_OPTIONS: ClientReportOptions = {
  hidden: [],
  introNote: null,
  coverPage: false,
};

/** The options of one report, with the names its cover shows. */
export interface ReportSetup {
  options: ClientReportOptions;
  cover: { client: string; host: string; preparedBy: string | null } | null;
}

export const REPORT_OPTIONS_COPY = {
  introduction: 'Introduction',
  coverTitle: (client: string) => `Report for ${client}`,
  site: 'Site',
  preparedBy: 'Prepared by',
  checked: 'Checked',
} as const;

/** Whether at least one section that every report has is shown. */
export const showsSomething = (hidden: readonly SectionKey[]): boolean =>
  ALWAYS_MADE.some((key) => !hidden.includes(key));

/** The note as a section, a paragraph for each line that has text. */
function introduction(note: string): DocSection {
  return {
    heading: REPORT_OPTIONS_COPY.introduction,
    blocks: note
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '')
      .map((text) => ({ type: 'text', text })),
  };
}

/** `doc` opened by the note, and behind the cover, when the setup has them. */
export function withSetup(doc: ReportDoc, setup: ReportSetup, checkedAt: string | null): ReportDoc {
  const { options, cover } = setup;
  const C = REPORT_OPTIONS_COPY;
  return {
    ...doc,
    ...(cover === null
      ? {}
      : {
          cover: {
            title: C.coverTitle(cover.client),
            rows: [
              { label: C.site, value: cover.host },
              ...(cover.preparedBy === null
                ? []
                : [{ label: C.preparedBy, value: cover.preparedBy }]),
              ...(checkedAt === null ? [] : [{ label: C.checked, value: checkedAt }]),
            ],
          },
        }),
    sections: [
      ...(options.introNote === null ? [] : [introduction(options.introNote)]),
      ...doc.sections,
    ],
  };
}
