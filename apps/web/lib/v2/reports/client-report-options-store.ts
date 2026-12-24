/**
 * Where a client's report options and an account's report templates are kept (S-531):
 * `client_report_options` and `report_templates`, which no client role is granted. These functions
 * take the service-role client, so a caller has its own session's answer for the site first
 * (`app/api/report-files/schedules/site/[siteId]/options/route.ts`), or holds a report row that
 * names it (`generate-run.ts`). Each statement names the account beside the site or the template.
 *
 * The tables come with the owner's migration (docs/specs/v2/s-531-client-report-options.sql), and
 * the code can be deployed before it is applied. Until then a read answers null and a write answers
 * `unavailable`; any other database error throws.
 */
import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import {
  DEFAULT_OPTIONS,
  SECTION_KEYS,
  TEMPLATES_MAX,
  type ClientReportOptions,
  type ReportSetup,
} from './client-report-options';

export interface OptionsSite {
  siteId: string;
  accountId: string;
}

export interface ReportTemplate {
  id: string;
  name: string;
}

/** What the options form of one client opens with. */
export interface ReportSettings {
  options: ClientReportOptions;
  templates: ReportTemplate[];
}

const OPTIONS = 'client_report_options';
const TEMPLATES = 'report_templates';
const COLUMNS = 'hidden_sections, intro_note, cover_page';

const OptionsRow = z.object({
  hidden_sections: z.array(z.enum(SECTION_KEYS)),
  intro_note: z.string().nullable(),
  cover_page: z.boolean(),
});
const TemplateRow = z.object({ id: z.uuid(), name: z.string() });
const SiteRow = z.object({ host: z.string(), client_name: z.string().nullable() });
const AccountRow = z.object({ name: z.string().nullable() });

/** The table is not there: Postgres's code for it, and PostgREST's for one not in its schema cache. */
const isMissing = (error: PostgrestError) => error.code === '42P01' || error.code === 'PGRST205';

function failed(what: string, error: PostgrestError): never {
  throw new Error(`report options: ${what}: ${error.code}`);
}

const fromRow = (row: unknown): ClientReportOptions => {
  const r = OptionsRow.parse(row);
  return { hidden: r.hidden_sections, introNote: r.intro_note, coverPage: r.cover_page };
};

const toRow = (o: ClientReportOptions) => ({
  hidden_sections: o.hidden,
  intro_note: o.introNote,
  cover_page: o.coverPage,
  updated_at: new Date().toISOString(),
});

/** The site's options, the defaults when none were saved; null while the table does not exist. */
export async function readReportOptions(
  admin: SupabaseClient,
  site: OptionsSite,
): Promise<ClientReportOptions | null> {
  const { data, error } = await admin
    .from(OPTIONS)
    .select(COLUMNS)
    .eq('site_id', site.siteId)
    .eq('account_id', site.accountId)
    .maybeSingle();
  if (error) return isMissing(error) ? null : failed('options read', error);
  return data === null ? DEFAULT_OPTIONS : fromRow(data);
}

/** The account's templates by name; null while the table does not exist. */
async function readTemplates(
  admin: SupabaseClient,
  accountId: string,
): Promise<ReportTemplate[] | null> {
  const { data, error } = await admin
    .from(TEMPLATES)
    .select('id, name')
    .eq('account_id', accountId)
    .order('name')
    .limit(TEMPLATES_MAX);
  if (error) return isMissing(error) ? null : failed('templates read', error);
  return z.array(TemplateRow).parse(data);
}

/** What the form shows; null while the tables do not exist, when the page has no such form. */
export async function readReportSettings(
  admin: SupabaseClient,
  site: OptionsSite,
): Promise<ReportSettings | null> {
  const [options, templates] = await Promise.all([
    readReportOptions(admin, site),
    readTemplates(admin, site.accountId),
  ]);
  return options === null || templates === null ? null : { options, templates };
}

export async function saveReportOptions(
  admin: SupabaseClient,
  site: OptionsSite,
  options: ClientReportOptions,
): Promise<'saved' | 'unavailable'> {
  const { error } = await admin
    .from(OPTIONS)
    .upsert(
      { site_id: site.siteId, account_id: site.accountId, ...toRow(options) },
      { onConflict: 'site_id' },
    );
  if (error) return isMissing(error) ? 'unavailable' : failed('options write', error);
  return 'saved';
}

/** Keeps `options` under `name`, over the account's template of that name when there is one. */
export async function saveReportTemplate(
  admin: SupabaseClient,
  accountId: string,
  name: string,
  options: ClientReportOptions,
): Promise<'saved' | 'full' | 'unavailable'> {
  const templates = await readTemplates(admin, accountId);
  if (templates === null) return 'unavailable';
  if (templates.length >= TEMPLATES_MAX && !templates.some((t) => t.name === name)) return 'full';
  const { error } = await admin
    .from(TEMPLATES)
    .upsert({ account_id: accountId, name, ...toRow(options) }, { onConflict: 'account_id,name' });
  if (error) return isMissing(error) ? 'unavailable' : failed('template write', error);
  return 'saved';
}

/** The options a template of this account holds; `gone` for any other id. */
export async function readReportTemplate(
  admin: SupabaseClient,
  accountId: string,
  templateId: string,
): Promise<ClientReportOptions | 'gone' | 'unavailable'> {
  const { data, error } = await admin
    .from(TEMPLATES)
    .select(COLUMNS)
    .eq('id', templateId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) return isMissing(error) ? 'unavailable' : failed('template read', error);
  return data === null ? 'gone' : fromRow(data);
}

/** What `generateReport` makes a client's report with: its options and, for a cover, its names. */
export async function readReportSetup(
  admin: SupabaseClient,
  site: OptionsSite,
): Promise<ReportSetup> {
  const options = (await readReportOptions(admin, site)) ?? DEFAULT_OPTIONS;
  if (!options.coverPage) return { options, cover: null };
  const [s, a] = await Promise.all([
    admin
      .from('sites')
      .select('host, client_name')
      .eq('id', site.siteId)
      .eq('account_id', site.accountId)
      .maybeSingle(),
    admin.from('accounts').select('name').eq('id', site.accountId).maybeSingle(),
  ]);
  if (s.error) failed('site read', s.error);
  if (a.error) failed('account read', a.error);
  const { host, client_name } = SiteRow.parse(s.data);
  const { name } = AccountRow.parse(a.data);
  return {
    options,
    cover: { client: client_name?.trim() || host, host, preparedBy: name?.trim() || null },
  };
}
