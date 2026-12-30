/**
 * What the Timeline page reads (issue #696), with the signed-in caller's own client, so row security
 * and column grants apply to each read. The site is settled first, against the live sites of the
 * account the caller acts in; a site that is not one of them is not found, and nothing of its history
 * is read. Free keeps no history, so none is read there either.
 */
import { IdSchema, type Change } from '@crawlmouse/types/v2';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Tier } from '../../entitlement-v2';
import type { Level } from '../monitor/incidents';
import { inLists, pagedRows } from '../monitor/paged';
import { changeFromRow, instantFromDb } from '../pipeline/rows';
import {
  MEMBER_DELIVERY_COLUMNS,
  MemberDeliverySchema,
  readDeliveries,
  type MemberDelivery,
} from '../record/read-deliveries';
import { historyStart, readEvents } from '../record/read-events';
import { listedChanges } from '../view/listed-changes';
import {
  STRIP_DAYS,
  type TimelineCheck,
  type TimelineEvent,
  type TimelineInput,
  type TimelineLook,
} from '../view/timeline';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export interface TimelineSite {
  id: string;
  host: string;
  /** A staging copy holds no slot of the plan. */
  staging: boolean;
  /** When the account added the site. */
  addedAt: string;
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
  const rows = await pagedRows<{
    id: string;
    host: string;
    staging_of_site_id: string | null;
    created_at: string;
  }>('timeline: sites', (from, to) =>
    session
      .from('sites')
      .select('id, host, staging_of_site_id, created_at')
      .eq('account_id', accountId)
      .is('removed_at', null)
      .order('created_at')
      .order('id')
      .range(from, to),
  );
  return rows.map((s) => ({
    id: s.id,
    host: s.host,
    staging: s.staging_of_site_id !== null,
    addedAt: instantFromDb(s.created_at),
  }));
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
  return asMemberSees(await readEvents(narrowed, siteId, now));
}

/** The changes a reader is shown, without the two columns that stood in. */
const asMemberSees = (changes: readonly Change[]): TimelineEvent[] =>
  // Only a grade row holds grade deltas, so the rule reads each row rightly under the stand-in.
  listedChanges(changes).map(({ subject: _subject, fix_id: _fixId, ...event }) => event);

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

/**
 * The site's full checks that ended in the days the crawler strip shows. One day more is read: the
 * strip counts days on the account's calendar, and the first can start up to an hour before
 * STRIP_DAYS times 24 hours ago, where the clocks went back.
 */
async function readChecks(
  session: SupabaseClient,
  siteId: string,
  now: Date,
): Promise<TimelineCheck[]> {
  const rows = await pagedRows<TimelineCheck>('timeline: checks', (from, to) =>
    session
      .from('checks')
      .select('id, site_id, status, finished_at, crawlers')
      .eq('site_id', siteId)
      .in('status', ['finished', 'partial'])
      .gte('finished_at', new Date(now.getTime() - (STRIP_DAYS + 1) * DAY_MS).toISOString())
      .order('finished_at', { ascending: false })
      .order('id')
      .range(from, to),
  );
  return rows.map((c) => ({ ...c, finished_at: instantFromDb(c.finished_at) }));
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
  const [events, looks, deliveries, incidents, checks] =
    since === null
      ? [[], [], [], [], []]
      : await Promise.all([
          memberEvents(session, site.id, now),
          readLooks(session, site.id, since),
          memberDeliveries(session, site.id),
          readOpenIncidents(session, site.id),
          readChecks(session, site.id, now),
        ]);
  return {
    kind: 'site',
    sites,
    site,
    input: {
      events,
      looks,
      checks,
      siteAddedAt: site.addedAt,
      deliveries,
      plan: viewer.tier,
      zone: viewer.account.timezone,
      now: now.toISOString(),
    },
    incidents,
  };
}

/** What today's status line needs of one site. */
export interface SiteToday {
  events: TimelineEvent[];
  looks: TimelineLook[];
  /** Without their parts, which the line does not say. */
  incidents: OpenIncident[];
}

/** The longest a day is, where the clocks go back. */
const LONGEST_DAY_MS = 25 * HOUR_MS;

/**
 * Today's records of the sites named, by site id: three lists read side by side for all the sites at
 * once, so the calls do not grow with the sites (up to `IN_LIST` of them). It reads back far enough
 * for today in any time zone; `timelineStatus` keeps what is today's. The caller passes sites of the
 * account it shows, and row security still applies. Throws when a read fails.
 */
export async function readToday(
  session: SupabaseClient,
  siteIds: readonly string[],
  now: Date,
): Promise<Map<string, SiteToday>> {
  const since = (ms: number) => new Date(now.getTime() - ms).toISOString();
  const listed = async (read: (ids: string[]) => Promise<Row[]>): Promise<Row[]> =>
    (await Promise.all(inLists(siteIds).map(read))).flat();
  const [changes, looks, incidents] = await Promise.all([
    listed((ids) =>
      pagedRows<Row>('status: changes', (from, to) =>
        session
          .from('changes')
          .select(CHANGE_COLUMNS)
          .in('site_id', ids)
          .gte('detected_at', since(LONGEST_DAY_MS))
          .order('detected_at', { ascending: false })
          .order('id')
          .range(from, to),
      ),
    ),
    listed((ids) =>
      pagedRows<Row>('status: looks', (from, to) =>
        session
          .from('looks')
          .select('id, site_id, kind, started_at, finished_at, outcome, read_count, failed_count')
          .in('site_id', ids)
          // An hourly row that ended today can have started a day before.
          .gte('started_at', since(LONGEST_DAY_MS + DAY_MS))
          .order('started_at', { ascending: false })
          .order('id')
          .range(from, to),
      ),
    ),
    listed((ids) =>
      pagedRows<Row>('status: incidents', (from, to) =>
        session
          .from('incidents')
          .select('id, site_id, level, opened_at')
          .in('site_id', ids)
          .is('closed_at', null)
          .order('opened_at', { ascending: false })
          .order('id')
          .range(from, to),
      ),
    ),
  ]);
  const today = new Map<string, SiteToday>(
    siteIds.map((id) => [id, { events: [], looks: [], incidents: [] }]),
  );
  for (const e of asMemberSees(changes.map((c) => changeFromRow({ ...c, ...NOT_GRANTED })))) {
    today.get(e.site_id)!.events.push(e);
  }
  for (const { site_id, ...l } of looks) {
    today.get(site_id as string)!.looks.push({
      ...(l as unknown as TimelineLook),
      started_at: instantFromDb(l.started_at),
      finished_at: l.finished_at === null ? null : instantFromDb(l.finished_at),
      crawler_access: null,
    });
  }
  for (const { site_id, ...i } of incidents) {
    today.get(site_id as string)!.incidents.push({
      ...(i as unknown as OpenIncident),
      opened_at: instantFromDb(i.opened_at),
      five_part: null,
    });
  }
  return today;
}
