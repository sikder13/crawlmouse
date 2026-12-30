/**
 * What the Timeline page reads (issue #696), with the signed-in caller's own client, so row security
 * and column grants apply to each read. The site is settled first, against the live sites of the
 * account the caller acts in; a site that is not one of them is not found, and nothing of its history
 * is read. Free keeps no history, so none is read there either.
 */
import { IdSchema } from '@crawlmouse/types/v2';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Tier } from '../../entitlement-v2';
import type { Level } from '../monitor/incidents';
import { pagedRows } from '../monitor/paged';
import { instantFromDb } from '../pipeline/rows';
import {
  MEMBER_DELIVERY_COLUMNS,
  MemberDeliverySchema,
  readDeliveries,
  type MemberDelivery,
} from '../record/read-deliveries';
import { historyStart, readEvents } from '../record/read-events';
import { listedChanges } from '../view/listed-changes';
import type { TimelineEvent, TimelineInput, TimelineLook } from '../view/timeline';

const DAY_MS = 86_400_000;

export interface TimelineSite {
  id: string;
  host: string;
  /** A staging copy holds no slot of the plan. */
  staging: boolean;
}

/** An open row of `public.incidents`, as the page needs it. */
export interface OpenIncident {
  id: string;
  level: Level;
  opened_at: string;
  five_part: unknown;
}

export type TimelineRead =
  /** The address names no live site of the account. */
  | { kind: 'not_found' }
  /** The account has no site, or the caller's seat covers none. */
  | { kind: 'no_site' }
  | {
      kind: 'site';
      sites: TimelineSite[];
      site: TimelineSite;
      input: TimelineInput;
      incidents: OpenIncident[];
    };

type Row = Record<string, unknown>;

/** The account's live sites the caller's seat covers, oldest first. */
export async function readSites(
  session: SupabaseClient,
  accountId: string,
): Promise<TimelineSite[]> {
  const rows = await pagedRows<{ id: string; host: string; staging_of_site_id: string | null }>(
    'timeline: sites',
    (from, to) =>
      session
        .from('sites')
        .select('id, host, staging_of_site_id')
        .eq('account_id', accountId)
        .is('removed_at', null)
        .order('created_at')
        .order('id')
        .range(from, to),
  );
  return rows.map((s) => ({ id: s.id, host: s.host, staging: s.staging_of_site_id !== null }));
}

/** The columns of `public.changes` a signed-in member is granted. */
const CHANGE_COLUMNS =
  'id, site_id, check_id, previous_check_id, detected_at, kind, severity, summary, where, ' +
  'pages_affected, ua, grade_deltas, cause, notified, source, about_host, evidence, before, after, ' +
  'incident_id, look_id';

/**
 * What stands in the two columns a member may not read, so that `readEvents` can check the row's
 * shape. `memberEvents` takes both out again, so neither is shown. `grade` is the one subject the
 * shape allows on each kind of change.
 */
const NOT_GRANTED = { subject: 'grade', fix_id: null };

type Answer = { data: Row[] | null; error: { code?: string } | null };
interface Query {
  eq(column: string, value: unknown): Query;
  gte(column: string, value: unknown): Query;
  order(column: string, options?: { ascending?: boolean }): Query;
  range(from: number, to: number): PromiseLike<Answer>;
}

/** The query with each answered row filled in; it has the calls `readEvents` makes and no other. */
const filled = (q: Query): Query => ({
  eq: (column, value) => filled(q.eq(column, value)),
  gte: (column, value) => filled(q.gte(column, value)),
  order: (column, options) => filled(q.order(column, options)),
  range: async (from, to) => {
    const { data, error } = await q.range(from, to);
    return { data: data?.map((row) => ({ ...row, ...NOT_GRANTED })) ?? null, error };
  },
});

/**
 * `readEvents` as a signed-in member. It selects every column of `changes`, which a member's session
 * is refused, so it is given that session with the select narrowed to the granted columns. The plan's
 * history limit is still the reader's, and row security still applies.
 */
async function memberEvents(
  session: SupabaseClient,
  siteId: string,
  now: Date,
): Promise<TimelineEvent[]> {
  const narrowed = {
    from: (table: string) =>
      table === 'changes'
        ? {
            select: () =>
              filled(session.from('changes').select(CHANGE_COLUMNS) as unknown as Query),
          }
        : session.from(table),
  } as unknown as SupabaseClient;
  // Only a grade row holds grade deltas, so the rule reads each row rightly under the stand-in.
  return listedChanges(await readEvents(narrowed, siteId, now)).map(
    ({ subject: _subject, fix_id: _fixId, ...event }) => event,
  );
}

const LOOK_COLUMNS =
  'id, kind, started_at, finished_at, outcome, read_count, failed_count, crawler_access';

async function readLooks(
  session: SupabaseClient,
  siteId: string,
  since: Date,
): Promise<TimelineLook[]> {
  const rows = await pagedRows<TimelineLook>('timeline: looks', (from, to) =>
    session
      .from('looks')
      .select(LOOK_COLUMNS)
      .eq('site_id', siteId)
      // The view keeps a look by when it ended, and an hourly row spans a day: one more is read.
      .gte('started_at', new Date(since.getTime() - DAY_MS).toISOString())
      .order('started_at', { ascending: false })
      .order('id')
      .range(from, to),
  );
  return rows.map((l) => ({
    ...l,
    started_at: instantFromDb(l.started_at),
    finished_at: l.finished_at === null ? null : instantFromDb(l.finished_at),
  }));
}

const memberDeliveries = (session: SupabaseClient, siteId: string): Promise<MemberDelivery[]> =>
  readDeliveries(
    {
      rows: async (query) => {
        const rows = await pagedRows<Row>('timeline: deliveries', (from, to) =>
          session
            .from('incident_deliveries')
            .select(MEMBER_DELIVERY_COLUMNS)
            .eq('site_id', query.siteId)
            .order('created_at')
            .order('id')
            .range(from, to),
        );
        return rows.map((d) => ({
          ...d,
          created_at: instantFromDb(d.created_at),
          updated_at: instantFromDb(d.updated_at),
          sent_at: d.sent_at === null ? null : instantFromDb(d.sent_at),
        }));
      },
    },
    { siteId },
    MemberDeliverySchema,
  );

async function readOpenIncidents(session: SupabaseClient, siteId: string): Promise<OpenIncident[]> {
  const rows = await pagedRows<OpenIncident>('timeline: incidents', (from, to) =>
    session
      .from('incidents')
      .select('id, level, opened_at, five_part')
      .eq('site_id', siteId)
      .is('closed_at', null)
      .order('opened_at', { ascending: false })
      .order('id')
      .range(from, to),
  );
  return rows.map((i) => ({ ...i, opened_at: instantFromDb(i.opened_at) }));
}

/**
 * The Timeline of the site `asked` names, or of the account's first site when it names none. Throws
 * when a read fails, so the page shows its error and not a timeline with days missing.
 */
export async function readTimeline(
  session: SupabaseClient,
  viewer: { tier: Tier; account: { id: string; timezone: string } },
  asked: string | undefined,
  now: Date,
): Promise<TimelineRead> {
  const id = asked === undefined ? null : IdSchema.safeParse(asked.toLowerCase());
  if (id && !id.success) return { kind: 'not_found' };
  const sites = await readSites(session, viewer.account.id);
  const site = id
    ? sites.find((s) => s.id === id.data)
    : (sites.find((s) => !s.staging) ?? sites[0]);
  if (!site) return { kind: id ? 'not_found' : 'no_site' };

  const since = historyStart(viewer.tier, now);
  const [events, looks, deliveries, incidents] =
    since === null
      ? [[], [], [], []]
      : await Promise.all([
          memberEvents(session, site.id, now),
          readLooks(session, site.id, since),
          memberDeliveries(session, site.id),
          readOpenIncidents(session, site.id),
        ]);
  return {
    kind: 'site',
    sites,
    site,
    input: {
      events,
      looks,
      deliveries,
      plan: viewer.tier,
      zone: viewer.account.timezone,
      now: now.toISOString(),
    },
    incidents,
  };
}
