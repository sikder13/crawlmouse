/**
 * Database rows, as PostgREST returns them (`to_jsonb` serialises a row the same way), to contract
 * records. The read-back (load.ts) and the pipeline's store both use them.
 *
 * Each converter reads the entity's fields from its contract schema and takes those from the row, so a
 * database-only or generated column is left behind; writes each of those fields that is a timestamp
 * as the contract's UTC instant, digit for digit (instantFromDb); and parses the record with the
 * entity's schema, so a row the contract refuses, or one read without a contract column, throws here.
 * A jsonb column holding JSON null and a SQL null both arrive as null, which is the contract's null.
 */
import type { DiffInputs } from '@crawlmouse/engine/v2/pipeline';
import {
  AccessTestSchema,
  ChangeSchema,
  CheckSchema,
  FingerprintSchema,
  FixEventSchema,
  FixSchema,
  FixTypeSchema,
  LinkEdgeSchema,
  MeasurementLineageSchema,
  PageResultSchema,
  SiteSchema,
  UsageEventSchema,
  type AccessTest,
  type Change,
  type Check,
  type Fix,
  type FixEvent,
  type LinkEdge,
  type MeasurementLineage,
  type PageResult,
  type Site,
  type UsageEvent,
} from '@crawlmouse/types/v2';
import { z } from 'zod';

type Row = Record<string, unknown>;

/** A timestamptz as Postgres writes it: a T or a space, any fraction, an offset in hours or hh:mm. */
const DB_TIMESTAMP =
  /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(\.\d+)?(Z|[+-]\d{2}(?::?\d{2})?)$/;

/**
 * A timestamptz as the contract's instant: UTC with a trailing Z, keeping every fractional digit
 * Postgres wrote (a JavaScript Date keeps milliseconds only, so the fraction is carried as text).
 */
export function instantFromDb(value: unknown): string {
  const m = typeof value === 'string' ? DB_TIMESTAMP.exec(value) : null;
  if (!m) throw new Error(`rows: not a timestamp: ${JSON.stringify(value)}`);
  const [, date, time, fraction = '', offset = 'Z'] = m;
  // Offsets are whole minutes, so moving to UTC leaves the fraction as it is.
  const zone =
    offset === 'Z' || offset.includes(':')
      ? offset
      : offset.length === 3
        ? `${offset}:00`
        : `${offset.slice(0, 3)}:${offset.slice(3)}`;
  const whole = new Date(`${date}T${time}${zone}`);
  if (Number.isNaN(whole.getTime())) throw new Error(`rows: not a timestamp: ${value}`);
  return `${whole.toISOString().slice(0, 19)}${fraction}Z`;
}

interface Def {
  type: string;
  format?: string;
  innerType?: z.ZodType;
}
const defOf = (schema: z.ZodType): Def => (schema as unknown as { _zod: { def: Def } })._zod.def;

/** The field holds a timestamp (z.iso.datetime), nullable or not. */
function isInstant(field: z.ZodType): boolean {
  let def = defOf(field);
  while ((def.type === 'nullable' || def.type === 'optional') && def.innerType)
    def = defOf(def.innerType);
  return def.type === 'string' && def.format === 'datetime';
}

interface ObjectSchema<T> {
  shape: Readonly<Record<string, z.ZodType>>;
  parse(value: unknown): T;
}

/**
 * `schema`'s fields from `row`, each timestamp as an instant, parsed. A field in `derived` is taken
 * from there instead: one the table stores under other columns.
 */
function contractRecord<T>(schema: ObjectSchema<T>, row: Row, derived: Row = {}): T {
  const record: Row = {};
  for (const [key, field] of Object.entries(schema.shape)) {
    if (Object.hasOwn(derived, key)) {
      record[key] = derived[key];
      continue;
    }
    const value = Object.hasOwn(row, key) ? row[key] : undefined;
    record[key] =
      value !== null && value !== undefined && isInstant(field) ? instantFromDb(value) : value;
  }
  return schema.parse(record);
}

/**
 * The fields a running check's progress gained after rows were first written with it (CC-42A). A
 * row written before then lacks them; it is read with each as null, which is what the pipeline
 * writes when it knows none of them, so a check running across the deploy is still read.
 */
const PROGRESS_ADDED = {
  waiting_since: null,
  sitemap_urls: null,
  robots_txt: null,
  jobs: null,
} as const;

/**
 * The field a check's coverage gained after rows were first written with it (inbox 084): a row
 * written before then lacks it, and is read with `stopped: null`, which says no reason is known.
 */
const COVERAGE_ADDED = { stopped: null, jobs: null, links_not_all_held: null } as const;

const isRecord = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * A coverage written before `stopped` was kept, with it as null; any other value as it is. Rows and
 * checks built before the deploy (a build stored, then persisted after it) are both read through it.
 */
export const withCoverageAdded = (coverage: unknown): unknown =>
  isRecord(coverage) ? { ...COVERAGE_ADDED, ...coverage } : coverage;

/** A job's progress gained `latest_at` after rows were first written with jobs (e1 note 030). */
const JOB_ADDED = { latest_at: null } as const;

/** A progress written before the fields above, with each as null; its jobs likewise. */
function withProgressAdded(progress: Row): Row {
  const p: Row = { ...PROGRESS_ADDED, ...progress };
  if (isRecord(p.jobs))
    p.jobs = Object.fromEntries(
      Object.entries(p.jobs).map(([k, j]) => [k, isRecord(j) ? { ...JOB_ADDED, ...j } : j]),
    );
  return p;
}

export function checkFromRow(row: Row): Check {
  const derived: Row = {};
  if (isRecord(row.progress)) derived.progress = withProgressAdded(row.progress);
  if (isRecord(row.coverage)) derived.coverage = withCoverageAdded(row.coverage);
  return contractRecord(CheckSchema, row, derived);
}
export const pageResultFromRow = (row: Row): PageResult => contractRecord(PageResultSchema, row);
export const linkEdgeFromRow = (row: Row): LinkEdge => contractRecord(LinkEdgeSchema, row);
export const accessTestFromRow = (row: Row): AccessTest => contractRecord(AccessTestSchema, row);
export const fixFromRow = (row: Row): Fix => contractRecord(FixSchema, row);
/**
 * The Change fields Ticket 0b stores (S-631). Each is optional in the contract, and a row stored
 * before anything writes it holds null in each. Null there is read as absent, so a check's changes
 * read back as the builder wrote them; a value that is stored is read as it is.
 */
const CHANGE_OPTIONAL_WHEN_NULL = [
  'source',
  'about_host',
  'evidence',
  'before',
  'after',
  'incident_id',
  'look_id',
] as const;

/** The fields recordEvent writes as null for a look's event, which are read back as null. */
const LOOK_NULLS_KEPT: ReadonlySet<string> = new Set(['source', 'evidence', 'before', 'after']);

export function changeFromRow(row: Row): Change {
  const read: Row = { ...row };
  // recordEvent writes source, evidence, before and after explicitly, as null when the look has
  // none (a manual look has no source). Readers give those nulls back as written. Columns missing
  // from an older row stay absent.
  const fromLook = row.look_id !== null && row.look_id !== undefined;
  for (const key of CHANGE_OPTIONAL_WHEN_NULL) {
    if (fromLook && LOOK_NULLS_KEPT.has(key)) continue;
    if (read[key] === null) delete read[key];
  }
  return contractRecord(ChangeSchema, read);
}
export const lineageFromRow = (row: Row): MeasurementLineage =>
  contractRecord(MeasurementLineageSchema, row);
export const usageEventFromRow = (row: Row): UsageEvent => contractRecord(UsageEventSchema, row);

/** A fix event carries its kind's fields only: who marked it done, or the check that measured it. */
export function fixEventFromRow(row: Row): FixEvent {
  const common = { id: row.id, fix_id: row.fix_id, at: instantFromDb(row.at), kind: row.kind };
  return FixEventSchema.parse(
    row.kind === 'marked_done'
      ? { ...common, by_seat_id: row.by_seat_id }
      : { ...common, check_id: row.check_id },
  );
}

const ScheduleSchema = SiteSchema.shape.schedule.unwrap();
const ClientReportSchema = SiteSchema.shape.client_report.unwrap();

/**
 * A site. Site.schedule is stored flattened as `schedule_<key>` columns, and Site.client_report as the
 * site's report_schedules row, which the row must carry under `report_schedules` (PostgREST's
 * `select('*, report_schedules(*)')` embeds it as an object, or an array of at most one; null or an
 * empty array when the site has none). A row read without it throws rather than report no client
 * report.
 */
export function siteFromRow(row: Row): Site {
  if (!Object.hasOwn(row, 'report_schedules'))
    throw new Error(
      'siteFromRow: the site row must carry its report_schedules row (select *, report_schedules(*))',
    );
  const report = oneScheduleRow(row.report_schedules);
  return contractRecord(SiteSchema, row, {
    schedule:
      row.schedule_cadence === null
        ? null
        : Object.fromEntries(
            Object.keys(ScheduleSchema.shape).map((key) => [key, row[`schedule_${key}`]]),
          ),
    client_report: report === null ? null : contractRecord(ClientReportSchema, report),
  });
}

function oneScheduleRow(value: unknown): Row | null {
  if (!Array.isArray(value)) return (value as Row | null) ?? null;
  if (value.length > 1) throw new Error('siteFromRow: more than one report_schedules row');
  return (value[0] as Row | undefined) ?? null;
}

const JobsSchema = z.strictObject({ crawl: z.boolean(), crawler_tests: z.boolean() });
const diffInputsShape = {
  page_cap: z.int().min(1),
  robots_txt: z.string().nullable(),
  detectors: z.array(FixTypeSchema),
  indeterminate: z.array(FingerprintSchema),
};

/** The engine's DiffInputs (checks.diff_inputs) as a check writes it: the next check's diff reads it back. */
export const DiffInputsSchema: z.ZodType<DiffInputs> = z.strictObject({
  jobs: JobsSchema,
  ...diffInputsShape,
});

/** The same as a row holds it: one written before owner rule R3 has no `jobs`. */
const StoredDiffInputsSchema = z.strictObject({ jobs: JobsSchema.optional(), ...diffInputsShape });

/**
 * Whether a stored check's crawl and crawler tests finished (owner rule R3), for a row written before
 * `diff_inputs.jobs` was: a finished check's both did. For a partial one, the crawl did unless the
 * stored coverage says it stopped (time ran out, the site stopped it) or, where it predates
 * `coverage.stopped`, it read fewer pages than it found (robots.txt's exclusions aside) below its page
 * cap; the crawler tests did when no sampled page lacks one (`untestedSampled`, null when not read).
 * A partial check that this reads as having finished both is not trusted with either.
 */
export function jobsOfRow(
  row: Row,
  pageCap: number,
  untestedSampled: number | null,
): DiffInputs['jobs'] {
  if (row.status === 'finished') return { crawl: true, crawler_tests: true };
  const c = (row.coverage ?? null) as {
    pages_discovered: number;
    pages_crawled: number;
    excluded_by_robots: number;
    stopped?: { time_ran_out: boolean; site_stopped: boolean } | null;
  } | null;
  const crawl =
    c !== null &&
    (c.stopped
      ? !c.stopped.time_ran_out && !c.stopped.site_stopped
      : c.pages_crawled + c.excluded_by_robots >= c.pages_discovered || c.pages_crawled >= pageCap);
  const crawler_tests = untestedSampled === 0;
  return crawl && crawler_tests ? { crawl: false, crawler_tests: false } : { crawl, crawler_tests };
}

/**
 * `checks.diff_inputs`, parsed; null when the check stored none. Its jobs are `diff_inputs.jobs`, else
 * `coverage.jobs`, else read off the row (`jobsOfRow`): pass a partial row's count of sampled pages
 * without a crawler test for that.
 */
export function diffInputsFromRow(
  row: Row,
  untestedSampled: number | null = null,
): DiffInputs | null {
  if (row.diff_inputs === null || row.diff_inputs === undefined) return null;
  const { jobs, ...rest } = StoredDiffInputsSchema.parse(row.diff_inputs);
  const recorded = (row.coverage as { jobs?: DiffInputs['jobs'] | null } | null)?.jobs ?? null;
  return { jobs: jobs ?? recorded ?? jobsOfRow(row, rest.page_cap, untestedSampled), ...rest };
}
