/**
 * The Today board's rows from the stored records (issue #647). Pure: `today-store.ts` reads them.
 *
 * What each row says, in this order:
 *
 * - An open incident, the most serious first, at its own level. One that is only for the record is not
 *   shown as open.
 * - Else a change found in the last day. No stored record decides the level of a change that opened no
 *   incident (`record-event.ts` writes none), so the row says it changed and gives no level.
 * - Else, when the last scheduled look read nothing or there is none, not checked, unless a manual look
 *   has read the site since.
 * - Else an incident that recovered in the last day.
 * - Else unchanged, since the last change recorded.
 *
 * A row says what is stored and leaves out what is not: no count of watched pages, no digest.
 */
import type { Change, Check, Site, Verdict } from '@crawlmouse/types/v2';
import { TODAY_COPY as COPY } from '../copy/agency-today';
import { listOf } from '../format';
import type { DeliveryChannel, DeliveryStatus, MessageKind } from '../record/read-deliveries';
import { monitoringUiOn } from '../sprint-switch';
import type { MissedWhy, TodayClient } from '../view/agency-today';
import { changeHref, siteChangesHref } from '../view/change-link';
import { listedChanges, withoutWithheldSeo } from '../view/listed-changes';
import type { FiveParts } from './five-parts';
import { recoveredChange } from './incident-sentence';
import { LEVELS, type Level } from './incidents';
import type { LookKind, LookResult } from './look-store';

const HOUR_MS = 3_600_000;
/** How long a change or a recovery stands on the board. */
export const RECENT_MS = 24 * HOUR_MS;
/** Past this since the last look ended, the hourly reads have stopped: three were due. */
export const STALE_MS = 3 * HOUR_MS;
/** A daily look opens as not finished; for this long it is taken to be still running. */
export const RUNNING_MS = HOUR_MS;

export interface TodayLook {
  kind: Extract<LookKind, 'hourly_robots_day' | 'daily_look' | 'manual_look'>;
  outcome: LookResult['outcome'];
  reason: string | null;
  started_at: string;
  /** For an hourly day, when its latest read ended. */
  finished_at: string | null;
  read_count: number;
}

export interface TodayIncident {
  id: string;
  site_id: string;
  opened_at: string;
  closed_at: string | null;
  level: Level;
  /** The one stored part the board shows. */
  five_part: Pick<FiveParts, 'what_changed'> | null;
  incident_deliveries: {
    message_kind: MessageKind;
    channel: DeliveryChannel;
    destination_label: string | null;
    status: DeliveryStatus;
  }[];
}

export interface TodayRoute {
  site_id: string | null;
  client_key: string | null;
  enabled: boolean;
}

export interface TodayRecords {
  /** Each site's last looks, scheduled and manual. */
  looks: ReadonlyMap<string, readonly TodayLook[]>;
  /** The open incidents, and those that recovered in the last day. */
  incidents: readonly TodayIncident[];
  routes: readonly TodayRoute[];
}

export interface TodayOptions {
  now: Date;
  /** Whether looks run for this account now, so a site with none may be told when its first is due. */
  looksRun: boolean;
  /** Whether incidents are on for this account; off, none is read. */
  incidents: boolean;
  /** Whether /alerts/<id> is served. */
  incidentPages: boolean;
  /** The reader, whom V2_MONITORING_UI is read for: where a change opens (`changeHref`). */
  userId: string | null;
  /** Whether the reader may ask for a look of a site that is not paused (`manualLooksFor`). */
  manualLooks: boolean;
}

const at = (ts: string) => Date.parse(ts);
const iso = (ts: string) => new Date(ts).toISOString();
const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

/** The reasons looks are stored with that say the site did not answer; any other is our own. */
const WHY: Readonly<Record<string, MissedWhy>> = {
  site_refused: 'refused',
  timeout: 'timeout',
  no_answer: 'no_answer',
  request_failed: 'no_answer',
  web_page: 'web_page',
  no_baseline: 'no_audit',
  no_pages: 'no_audit',
};

function missed(look: TodayLook, ended: string): TodayClient['look'] {
  const status = /^http_(\d{3})$/.exec(look.reason ?? '')?.[1];
  if (status) return { outcome: 'missed', at: ended, status: Number(status) };
  const why = look.reason !== null && Object.hasOwn(WHY, look.reason) ? WHY[look.reason]! : null;
  return { outcome: 'missed', at: ended, why: why ?? 'unfinished' };
}

const unread = ({ outcome }: TodayLook) => outcome === 'failed' || outcome === 'refused';

/**
 * The last look. A site is read only when the last scheduled look of each kind it has read it: robots.txt
 * read an hour ago does not say what the pages answered. A manual look reads both, so one that read the
 * site answers for every scheduled look before it. One that did not says nothing here.
 */
export function lastLook(
  looks: readonly TodayLook[],
  { now, looksRun }: Pick<TodayOptions, 'now' | 'looksRun'>,
  paused: boolean,
): TodayClient['look'] {
  const ended = looks
    .flatMap((look) => (look.finished_at === null ? [] : [{ look, end: iso(look.finished_at) }]))
    .filter(({ look }) => look.kind !== 'manual_look' || !unread(look))
    // An hourly day opened before its first read holds no read yet.
    .filter(({ look }) => look.read_count > 0)
    .filter(
      ({ look }) =>
        look.reason !== 'not_finished' || now.getTime() - at(look.started_at) >= RUNNING_MS,
    )
    .sort((a, b) => at(b.end) - at(a.end));
  const last = ended[0]?.end ?? null;
  if (paused) return { outcome: 'none', why: 'paused', last };
  if (last === null)
    return { outcome: 'none', why: looksRun ? 'first_soon' : 'none_yet', last: null };
  if (now.getTime() - at(last) > STALE_MS) return { outcome: 'none', why: 'stopped', last };
  const manual = ended.find(({ look }) => look.kind === 'manual_look');
  const miss = (['hourly_robots_day', 'daily_look'] as const)
    .flatMap((kind) => ended.find(({ look }) => look.kind === kind) ?? [])
    .filter(({ look, end }) => unread(look) && !(manual && at(manual.end) >= at(end)))
    .sort((a, b) => at(b.end) - at(a.end))[0];
  return miss ? missed(miss.look, miss.end) : { outcome: 'read', at: last };
}

// ── who was told ─────────────────────────────────────────────────────────────────────────────────

const CHANNEL: Readonly<Record<DeliveryChannel, string>> = {
  email: 'email',
  slack: 'Slack',
  webhook: 'webhook',
};
const named = (channel: DeliveryChannel, label: string | null) =>
  label === null ? CHANNEL[channel] : `${CHANNEL[channel]} (${label})`;

/** The incident's messages that were sent, for its opening or for its recovery. */
function toldOfIncident(i: TodayIncident): string {
  const about = i.incident_deliveries.filter(
    (d) => (d.message_kind === 'recovered') === (i.closed_at !== null),
  );
  const sent = about.filter((d) => d.status === 'sent');
  if (sent.length > 0)
    return COPY.told.by(
      listOf([...new Set(sent.map((d) => named(d.channel, d.destination_label)))]),
    );
  if (about.some((d) => d.status === 'pending')) return COPY.told.nobodyYet;
  return about.some((d) => d.status === 'failed') ? COPY.told.failed : COPY.told.nobody;
}

const toldOfChange = ({ notified }: Change): string =>
  notified === null
    ? COPY.told.nobody
    : COPY.told.by(
        listOf(
          notified.channels.map((c) => named(c, c === 'slack' ? notified.slack_channel : null)),
        ),
      );

/** Whether a route that is on covers the site: its own, else its client's (`resolveDestinations`). */
function clientAlertsOn(site: Site, routes: readonly TodayRoute[]): boolean {
  const key = site.client_name?.trim().toLowerCase() || null;
  return routes.some(
    (r) => r.enabled && (r.site_id === site.id || (key !== null && r.client_key === key)),
  );
}

// ── the rows ─────────────────────────────────────────────────────────────────────────────────────

type Kept = Pick<Check, 'id' | 'crawlers' | 'technical_seo'>;

/** The changes a reader is shown, newest first; what a first audit found is not a change. */
function shownChanges(changes: readonly Change[], checks: readonly Kept[]): Change[] {
  const rank = { bad: 0, warn: 1, none: 2, info: 3 } as const;
  return listedChanges(withoutWithheldSeo(changes, checks))
    .filter(
      (c) =>
        c.kind !== 'baseline' &&
        !(c.kind === 'opened' && c.check_id !== null && c.previous_check_id === null),
    )
    .sort(
      (a, b) =>
        at(b.detected_at) - at(a.detected_at) ||
        rank[a.severity ?? 'none'] - rank[b.severity ?? 'none'] ||
        a.id.localeCompare(b.id),
    );
}

/** The crawler's verdict at the check that found the change, which a "blocked" rests on. */
function verdictsOf(c: Change, checks: ReadonlyMap<string, Kept>): Verdict[] {
  const check = c.check_id === null ? undefined : checks.get(c.check_id);
  const crawler = c.ua === null ? undefined : check?.crawlers.find((x) => x.ua === c.ua);
  return crawler ? [crawler.verdict] : [];
}

/** Whether the change is the ended incident's: linked to it, or found while it was open. */
const partOf = (i: TodayIncident, c: Change): boolean =>
  c.incident_id === i.id ||
  (at(c.detected_at) >= at(i.opened_at) && at(c.detected_at) <= at(i.closed_at!));

/** What an incident that ended says: the state now where its stored part names it. */
function endedText(i: TodayIncident, linked: Change | undefined): string {
  const what = i.five_part?.what_changed ?? linked?.summary;
  if (what === undefined) return COPY.incidentOver;
  // Which crawler it was is in the part's own words; the name given here is used by no sentence kept.
  const { recovered } = recoveredChange({ condition: 'block', crawler: '' }, what);
  return sentence(recovered ?? COPY.over(what));
}

export function todayClients(
  d: { sites: readonly Site[]; checks: readonly Kept[]; changes: readonly Change[] },
  records: TodayRecords,
  options: TodayOptions,
): TodayClient[] {
  const now = options.now.getTime();
  const checks = new Map(d.checks.map((c) => [c.id, c]));
  const changesOf = new Map<string, Change[]>();
  for (const c of shownChanges(d.changes, d.checks))
    changesOf.set(c.site_id, [...(changesOf.get(c.site_id) ?? []), c]);

  return d.sites.map((site): TodayClient => {
    const changes = changesOf.get(site.id) ?? [];
    const incidents = records.incidents.filter((i) => i.site_id === site.id);
    const incident =
      incidents
        .filter((i) => i.closed_at === null && i.level !== 'for_the_record')
        .sort(
          (a, b) =>
            LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) || at(a.opened_at) - at(b.opened_at),
        )[0] ?? null;
    const ended =
      incidents
        .filter((i) => i.closed_at !== null)
        .sort((a, b) => at(b.closed_at!) - at(a.closed_at!))[0] ?? null;
    // What was found while the incident was open, its recovery included, is over with it.
    const recent = changes.filter(
      (c) => now - at(c.detected_at) < RECENT_MS && !(ended !== null && partOf(ended, c)),
    );
    const change = incident === null ? (recent[0] ?? null) : null;
    /** The change an incident without its stored parts is told by. */
    const linkedTo = (i: TodayIncident) => changes.find((c) => c.incident_id === i.id);
    const withClient = (told: string) =>
      clientAlertsOn(site, records.routes) ? told : `${sentence(told)} ${COPY.told.clientOff}`;

    const timeline = {
      label: COPY.actions.timeline,
      href: siteChangesHref(options.userId, site.id),
    };
    const base = {
      id: site.id,
      host: site.host,
      look: lastLook(records.looks.get(site.id) ?? [], options, site.paused),
      open: null,
      recovery: null,
      lastChangeAt: changes[0]?.detected_at ?? null,
      told: COPY.told.nobody as string,
      // The changes page of a site with no change has nothing to open.
      action: changes.length > 0 ? timeline : null,
      mayLook: options.manualLooks && !site.paused,
    } satisfies TodayClient;
    const incidentAction = (i: TodayIncident) =>
      options.incidentPages
        ? { label: COPY.actions.incident, href: `/alerts/${encodeURIComponent(i.id)}` }
        : base.action;

    if (incident !== null) {
      const text =
        incident.five_part?.what_changed ?? linkedTo(incident)?.summary ?? COPY.incidentOpen;
      return {
        ...base,
        open: {
          severity: incident.level === 'urgent' ? 'urgent' : 'worth_knowing',
          since: iso(incident.opened_at),
          finding: { kind: 'recorded', text: sentence(text), verdicts: [] },
        },
        told: withClient(toldOfIncident(incident)),
        action: incidentAction(incident),
      };
    }
    if (change !== null) {
      const more = recent.length - 1;
      return {
        ...base,
        open: {
          severity: 'changed',
          since: change.detected_at,
          finding: {
            kind: 'recorded',
            text: `${sentence(change.summary)}${more > 0 ? ` ${COPY.more(more)}` : ''}`,
            verdicts: verdictsOf(change, checks),
          },
        },
        told: withClient(toldOfChange(change)),
        // The Timeline has every change; the Changes log lists what an audit found and no look's own.
        action:
          change.check_id === null && !monitoringUiOn(options.userId)
            ? timeline
            : { label: COPY.actions.change, href: changeHref(options.userId, change) },
      };
    }
    if (ended !== null && base.look.outcome === 'read') {
      return {
        ...base,
        recovery: {
          at: iso(ended.closed_at!),
          since: iso(ended.opened_at),
          finding: { kind: 'recorded', text: endedText(ended, linkedTo(ended)), verdicts: [] },
        },
        told: withClient(toldOfIncident(ended)),
        action: incidentAction(ended),
      };
    }
    return base;
  });
}
