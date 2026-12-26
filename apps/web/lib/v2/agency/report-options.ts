/**
 * One client's report options (S-531): the route's two bodies and its answers. A form is answered
 * with a 303 back to Client reports and a notice, JSON with JSON, as the schedule routes answer
 * (schedules.ts).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { noticeTo, refuseTo, type NoticeCode, type RequestBody } from '../account/route';
import {
  NOTE_MAX,
  SECTION_KEYS,
  sectionField,
  showsSomething,
  TEMPLATE_NAME_MAX,
  type ClientReportOptions,
  type SectionKey,
} from '../reports/client-report-options';
import {
  readReportTemplate,
  saveReportOptions,
  saveReportTemplate,
} from '../reports/client-report-options-store';
import { CLIENT_REPORTS_PAGE, type ClientSite } from './schedules';

/**
 * Text a person typed, as it is stored: line ends as `\n`, and without control characters, unpaired
 * surrogates and the marks that reorder the text after them.
 */
const typed = (s: string): string =>
  s
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/(?!\n)\p{Cc}|\p{Cs}|[\u202A-\u202E\u2066-\u2069]/gu, '')
    .trim();

const within = (s: string, max: number) => Array.from(s).length <= max;

const OptionsBody = z
  .strictObject({
    /** The sections the report shows; each other one is left out. */
    sections: z.array(z.enum(SECTION_KEYS)),
    introNote: z
      .string()
      .transform(typed)
      .refine((s) => within(s, NOTE_MAX))
      .nullable(),
    coverPage: z.boolean(),
    /** Given, the same options are also kept as the account's template of this name. */
    templateName: z
      .string()
      .transform((s) => typed(s).replace(/\s+/g, ' '))
      .refine((s) => s !== '' && within(s, TEMPLATE_NAME_MAX))
      .optional(),
  })
  .transform(({ sections, introNote, coverPage, templateName }) => ({
    options: {
      hidden: SECTION_KEYS.filter((key) => !sections.includes(key)),
      introNote: introNote || null,
      coverPage,
    } satisfies ClientReportOptions,
    templateName: templateName ?? null,
  }))
  .refine(({ options }) => showsSomething(options.hidden));

/** A form's options as JSON sends them: a box is `on` or not posted, an empty text is none. */
function optionsAsJson(fields: RequestBody['fields']): Record<string, unknown> {
  const { introNote, coverPage, templateName, ...rest } = fields;
  const ticked = (key: SectionKey) => rest[sectionField(key)] === 'on';
  const boxes = new Set(SECTION_KEYS.filter(ticked).map(sectionField));
  return {
    // A field that is not one of the form's stays, and the strict body refuses it.
    ...Object.fromEntries(Object.entries(rest).filter(([name]) => !boxes.has(name))),
    sections: SECTION_KEYS.filter(ticked),
    introNote: introNote === undefined || introNote === '' ? null : introNote,
    coverPage: coverPage === undefined ? false : coverPage === 'on' || coverPage,
    ...(templateName === undefined || templateName === '' ? {} : { templateName }),
  };
}

/** PUT …/options: `{sections, introNote, coverPage, templateName?}`. */
export function parseOptionsBody(body: RequestBody) {
  const r = OptionsBody.safeParse(body.kind === 'form' ? optionsAsJson(body.fields) : body.fields);
  return r.success ? r.data : null;
}

const TemplateBody = z.strictObject({ templateId: z.uuid() });

type Kind = RequestBody['kind'];

const refused = (kind: Kind, status: number, code: NoticeCode) =>
  refuseTo(kind, CLIENT_REPORTS_PAGE, status, code);

const done = (kind: Kind, code: NoticeCode, options: ClientReportOptions) =>
  kind === 'form' ? noticeTo(CLIENT_REPORTS_PAGE, code) : Response.json({ code, options });

/** PUT …/options: saves the site's options and, with a name, the account's template of them. */
export async function saveOptions(
  admin: SupabaseClient,
  site: ClientSite,
  body: RequestBody | null,
): Promise<Response> {
  const kind = body?.kind ?? 'json';
  const input = body && parseOptionsBody(body);
  if (!input) return refused(kind, 400, 'report_options_invalid');
  const { options, templateName } = input;
  // The template first: when the account has no room for it, nothing is changed.
  if (templateName !== null) {
    const kept = await saveReportTemplate(admin, site.accountId, templateName, options);
    if (kept === 'full') return refused(kind, 409, 'report_templates_full');
    if (kept === 'unavailable') return refused(kind, 503, 'report_options_unavailable');
  }
  if ((await saveReportOptions(admin, site, options)) === 'unavailable') {
    return refused(kind, 503, 'report_options_unavailable');
  }
  return done(
    kind,
    templateName === null ? 'report_options_saved' : 'report_template_saved',
    options,
  );
}

/** PATCH …/options: copies one of the account's own templates to the site. */
export async function useTemplate(
  admin: SupabaseClient,
  site: ClientSite,
  body: RequestBody | null,
): Promise<Response> {
  const kind = body?.kind ?? 'json';
  const input = TemplateBody.safeParse(body?.fields);
  if (!input.success) return refused(kind, 400, 'invalid');
  const options = await readReportTemplate(admin, site.accountId, input.data.templateId);
  // Another account's template and one that does not exist are answered alike.
  if (options === 'gone') return refused(kind, 409, 'report_template_gone');
  if (
    options === 'unavailable' ||
    (await saveReportOptions(admin, site, options)) === 'unavailable'
  ) {
    return refused(kind, 503, 'report_options_unavailable');
  }
  return done(kind, 'report_template_used', options);
}
