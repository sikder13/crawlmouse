/**
 * The incident and delivery store (issue #662): `public.incidents` and `public.incident_deliveries`
 * over the service-role client, for one account. incidents.ts and confirm-read.ts decide; this reads
 * what they need and stores what they answer. It sends nothing and applies no daily cap.
 *
 * - Both switches are asked on entry and again before each write (`incidentsOn`). Off, a write answers
 *   `off` and a read answers nothing.
 * - An incident names no account, so each call goes through the account's own sites. Another account's
 *   incident, site or delivery, and a removed site's, answer `not_found`. Which of the account's sites
 *   a scoped seat may see is `is_member_for_site`'s to say, and the caller asks it.
 * - Each update names the state it was decided from, so one that lost a race changes no row; the state
 *   is then read again. `incidents_site_cause_open_uq` settles two opens of one cause.
 * - It writes no row of `changes`: docs/ops/incident-storage-switch.md says why.
 */
import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { toPersistableText } from '@crawlmouse/engine/text-safety';
import { IdSchema, instant, TimestampSchema } from '@crawlmouse/types/v2';
import { z } from 'zod';
import { instantFromDb } from '../pipeline/rows';
import {
  DELIVERY_COLUMNS,
  deliveryFromRow,
  DeliverySchema,
  type Delivery,
} from '../record/read-deliveries';
import { incidentSwitches } from '../sprint-flags';
import { decideConfirm, type ConfirmAnswer, type ConfirmRead, type Sighting } from './confirm-read';
import { bounced, deliveryRow, type Outcome, type PlannedDelivery } from './delivery-rules';
import { FivePartsSchema, SEEN_SOURCES, type FiveParts, type SeenSource } from './five-parts';
import {
  accept,
  acknowledge,
  LEVELS,
  onSighting,
  openIncident,
  recover,
  supersede,
  type Cause,
  type Incident,
  type SightingAnswer,
} from './incidents';
import { inLists, pagedRows } from './paged';

type Env = Readonly<Record<string, string | undefined>>;
type Row = Record<string, unknown>;

/** What the switches are read from. */
export interface IncidentGate {
  env: Env;
  /** look-wiring.ts's, which holds the seat rule of `preview`. */
  engineOn(env: Env, sb: SupabaseClient, accountId: string): Promise<boolean>;
}

/** Whether both switches are on for an account. */
export async function incidentsOn(
  { env, engineOn }: IncidentGate,
  sb: SupabaseClient,
  accountId: string,
): Promise<boolean> {
  const both = incidentSwitches(env);
  if (both === 'off') return false;
  return engineOn({ ...env, V2_MONITORING_ENGINE: both === 'on' ? '1' : both }, sb, accountId);
}

const StoredIncidentSchema = z.strictObject({
  id: IdSchema,
  site_id: IdSchema,
  cause_key: z.string(),
  level: z.enum(LEVELS),
  opened_at: TimestampSchema,
  last_seen_at: TimestampSchema,
  closed_at: TimestampSchema.nullable(),
  close_reason: z.enum(['recovered', 'accepted', 'superseded']).nullable(),
  /** The seat that said "I'm on it", and when. */
  acknowledged_by: IdSchema.nullable(),
  acknowledged_at: TimestampSchema.nullable(),
  acknowledged_note: z.string().nullable(),
  /** The seat that said "This is intended", and when. */
  accepted_by: IdSchema.nullable(),
  accepted_at: TimestampSchema.nullable(),
  accepted_note: z.string().nullable(),
  five_part: FivePartsSchema.nullable(),
  /** How it was first seen, as it was when it opened; null when nothing said. No update sets it. */
  seen_source: z.enum(SEEN_SOURCES).nullable(),
});
export type StoredIncident = z.infer<typeof StoredIncidentSchema>;

const INCIDENT_COLUMNS = Object.keys(StoredIncidentSchema.shape).join(', ');

function incidentFromRow(row: Row): StoredIncident {
  const at = (value: unknown) => (value === null ? null : instantFromDb(value));
  return StoredIncidentSchema.parse({
    ...row,
    opened_at: at(row.opened_at),
    last_seen_at: at(row.last_seen_at),
    closed_at: at(row.closed_at),
    acknowledged_at: at(row.acknowledged_at),
    accepted_at: at(row.accepted_at),
  });
}

/** Why nothing was done: a switch is off, or the account has no such incident, site or delivery. */
export type Refused = { step: 'off' } | { step: 'not_found' };

export type IncidentChange =
  | Refused
  /** The seat is not an active one of the account. */
  | { step: 'not_seated' }
  | { step: 'changed'; incident: StoredIncident }
  /** Already so, or closed: the incident as it stands. */
  | { step: 'unchanged'; incident: StoredIncident };

export type DeliveryChange =
  | Refused
  | { step: 'changed'; delivery: Delivery }
  /** The row was not in the state the change starts from: the row as it stands. */
  | { step: 'unchanged'; delivery: Delivery };

/** Who acts, when, and what they said, if anything: 500 characters at most. */
export interface Act {
  seatId: string;
  at: string;
  note?: string;
}

/** Where the next page starts: after this incident. */
export type IncidentCursor = Pick<StoredIncident, 'opened_at' | 'id'>;

export interface IncidentList {
  /** Only these sites, such as those a scoped seat may see; the account's every site when absent. */
  siteIds?: readonly string[];
  after?: IncidentCursor;
  /** 1 to MAX_PAGE; 50 when absent. */
  limit?: number;
}

export const MAX_PAGE = 200;
export const MAX_ATTEMPTS = 5;

/** What a try answered, for the row it was claimed as. */
export type TryOutcome = Extract<Outcome, { status: 'sent' | 'failed' }>;

export interface IncidentStore {
  /**
   * A look saw a cause. An urgent one that would open answers `confirm`, and nothing is stored.
   * `source` is stored only when this opens the incident; null when absent.
   */
  sighted(
    cause: Cause,
    at: string,
    parts: FiveParts | null,
    source?: SeenSource | null,
  ): Promise<SightingAnswer | Refused>;
  /**
   * The 2-minute confirm read of a sighting: the way an urgent incident opens. `source` is the
   * sighting's, and not the confirm read's.
   */
  confirmed(
    sighting: Sighting,
    read: ConfirmRead,
    parts: FiveParts | null,
    source?: SeenSource | null,
  ): Promise<ConfirmAnswer | { outcome: Refused['step'] }>;
  /** "I'm on it". */
  acknowledge(incidentId: string, act: Act): Promise<IncidentChange>;
  /** "This is intended". */
  accept(incidentId: string, act: Act): Promise<IncidentChange>;
  recover(incidentId: string, at: string): Promise<IncidentChange>;
  supersede(incidentId: string, at: string): Promise<IncidentChange>;
  incident(incidentId: string): Promise<StoredIncident | null>;
  /** Newest first, then by id, whatever became of their deliveries. */
  incidents(
    list?: IncidentList,
  ): Promise<{ incidents: StoredIncident[]; next: IncidentCursor | null }>;
  /**
   * Stores a planned delivery before anything is sent, or as suppressed. `unchanged` is the row its
   * key already has.
   */
  addDelivery(
    planned: PlannedDelivery,
    outcome: Extract<Outcome, { status: 'pending' | 'suppressed' }>,
    at: string,
  ): Promise<DeliveryChange>;
  /**
   * Takes a delivery for one try. Send only on `changed`. A pending row is taken once, and a failed
   * one once its `next_retry_at` has come, up to MAX_ATTEMPTS. A row left `pending` with an attempt
   * counted is one whose try never reported: it is not taken again, since it may have been sent.
   */
  claim(idempotencyKey: string, at: string): Promise<DeliveryChange>;
  /** How the try of a claimed row went. */
  settle(
    claimed: Pick<Delivery, 'id' | 'attempts'>,
    outcome: TryOutcome,
    at: string,
  ): Promise<DeliveryChange>;
  /** A sent email came back. It is not tried again. */
  bounce(deliveryId: string, at: string): Promise<DeliveryChange>;
}

const UNIQUE_VIOLATION = '23505';
const NOTE_CHARACTERS = 500;
/** How often a write that lost a race is decided again before the caller is told. */
const TRIES = 5;

/** Names what was asked and Postgres's code only: a message can quote the row. */
const check = (what: string, error: { code?: string } | null): void => {
  if (error) throw new Error(`incident store: ${what}: ${error.code ?? 'error'}`);
};
const lostEachRace = (what: string) => new Error(`incident store: ${what}: lost ${TRIES} races`);

/** An email address with its local part whole (a masked one has … or * before the @). */
const RAW_ADDRESS = /[\w.%+-]@[\w-]+\.\w/;
/** A URL, or a host with a path, such as a Slack webhook's without its scheme. */
const RAW_URL = /:\/\/|[\w-]\.[a-z]{2,}(?::\d+)?\/\S/i;

/** Refuses a row that would store where the message goes, rather than its hash and masked label. */
function holdsNoDestination(d: PlannedDelivery): void {
  for (const column of ['destination_label', 'idempotency_key'] as const) {
    const text = d[column] ?? '';
    if (RAW_ADDRESS.test(text) || RAW_URL.test(text)) {
      throw new RangeError(`incident store: ${column} holds an address or a URL`);
    }
  }
}

function noteOf(note: string | undefined): string | null {
  const text = note?.trim() ?? '';
  if (text.length > NOTE_CHARACTERS) throw new RangeError('incident store: a note is too long');
  return toPersistableText(text, NOTE_CHARACTERS * 4) || null;
}

const newestFirst = (a: IncidentCursor, b: IncidentCursor) =>
  instant(b.opened_at) - instant(a.opened_at) || (a.id < b.id ? -1 : 1);

export function incidentStore(
  gate: IncidentGate,
  sb: SupabaseClient,
  accountId: string,
): IncidentStore {
  const on = () => incidentsOn(gate, sb, accountId);

  async function ownsSite(siteId: string): Promise<boolean> {
    const { data, error } = await sb
      .from('sites')
      .select('id')
      .eq('id', siteId)
      .eq('account_id', accountId)
      .is('removed_at', null)
      .maybeSingle();
    check('reading a site', error);
    return data !== null;
  }

  async function find(incidentId: string): Promise<StoredIncident | null> {
    const { data, error } = await sb
      .from('incidents')
      .select(INCIDENT_COLUMNS)
      .eq('id', incidentId)
      .maybeSingle();
    check('reading an incident', error);
    if (data === null) return null;
    const incident = incidentFromRow(data as unknown as Row);
    return (await ownsSite(incident.site_id)) ? incident : null;
  }

  const ofCause = (cause: Cause) =>
    sb
      .from('incidents')
      .select(INCIDENT_COLUMNS)
      .eq('site_id', cause.site_id)
      .eq('cause_key', cause.cause_key);

  async function accepted(cause: Cause): Promise<StoredIncident[]> {
    const { data, error } = await ofCause(cause)
      .eq('close_reason', 'accepted')
      .order('closed_at', { ascending: false })
      .limit(1);
    check('reading an accepted cause', error);
    return ((data ?? []) as unknown as Row[]).map(incidentFromRow);
  }

  /** What the state machine reads of a cause: its open incident, and one that was accepted. */
  async function standing(cause: Cause): Promise<Incident[]> {
    const { data, error } = await ofCause(cause).is('closed_at', null);
    check('reading an open incident', error);
    return [...((data ?? []) as unknown as Row[]).map(incidentFromRow), ...(await accepted(cause))];
  }

  /**
   * Stores what `decide` answers for a cause, deciding again when another writer was first. Null when
   * it has no answer to store.
   */
  async function see(
    cause: Cause,
    parts: FiveParts | null,
    seen_source: SeenSource | null,
    decide: (incidents: readonly Incident[], id: string) => SightingAnswer | null,
  ): Promise<SightingAnswer | Refused | null> {
    if (!(await on())) return { step: 'off' };
    if (!(await ownsSite(cause.site_id))) return { step: 'not_found' };
    const five_part = parts === null ? null : FivePartsSchema.parse(parts);
    for (let n = 0; n < TRIES; n++) {
      const incidents = await standing(cause);
      const answer = decide(incidents, randomUUID());
      if (answer?.step !== 'open' && answer?.step !== 'still_open') return answer;
      const { id, last_seen_at } = answer.incident;
      if (!(await on())) return { step: 'off' };

      if (answer.step === 'open') {
        const row = { ...answer.incident, five_part, seen_source };
        const { error } = await sb.from('incidents').insert(row);
        if (error?.code === UNIQUE_VIOLATION) continue;
        check('opening an incident', error);
        // Opened and accepted by others since the read: this one would repeat an accepted cause.
        if ((await accepted(cause)).length === 0) return answer;
        const undone = await sb.from('incidents').delete().eq('id', id).is('closed_at', null);
        check('taking back an accepted cause', undone.error);
        return { step: 'accepted' };
      }

      // Seen as late or later already.
      if (openIncident(incidents, cause)?.last_seen_at === last_seen_at) return answer;
      const { data, error } = await sb
        .from('incidents')
        .update({ last_seen_at })
        .eq('id', id)
        .is('closed_at', null)
        .lt('last_seen_at', last_seen_at)
        .select('id');
      check('seeing an incident again', error);
      if ((data ?? []).length > 0) return answer;
    }
    throw lostEachRace('storing a sighting');
  }

  /**
   * Stores a transition. Each column a transition sets was null before it, and the update asks that
   * they still are and that the incident is open.
   */
  async function change(
    incidentId: string,
    next: (incident: StoredIncident) => StoredIncident,
    seatId?: string,
  ): Promise<IncidentChange> {
    if (!(await on())) return { step: 'off' };
    for (let n = 0; n < TRIES; n++) {
      const had = await find(incidentId);
      if (had === null) return { step: 'not_found' };
      if (seatId !== undefined && !(await seated(seatId))) return { step: 'not_seated' };
      const incident = next(had);
      if (incident === had) return { step: 'unchanged', incident };
      if (!(await on())) return { step: 'off' };
      const set = Object.fromEntries(
        Object.entries(incident).filter(([k, v]) => v !== had[k as keyof StoredIncident]),
      );
      let update = sb.from('incidents').update(set).eq('id', incidentId).is('closed_at', null);
      for (const column of Object.keys(set)) update = update.is(column, null);
      const { data, error } = await update.select('id');
      check('changing an incident', error);
      if ((data ?? []).length > 0) return { step: 'changed', incident };
    }
    throw lostEachRace('changing an incident');
  }

  async function seated(seatId: string): Promise<boolean> {
    const { data, error } = await sb
      .from('seats')
      .select('id')
      .eq('id', seatId)
      .eq('account_id', accountId)
      .eq('status', 'active')
      .maybeSingle();
    check('reading a seat', error);
    return data !== null;
  }

  async function delivery(
    column: 'id' | 'idempotency_key',
    value: string,
  ): Promise<Delivery | null> {
    const { data, error } = await sb
      .from('incident_deliveries')
      .select(DELIVERY_COLUMNS)
      .eq(column, value)
      .eq('account_id', accountId)
      .maybeSingle();
    check('reading a delivery', error);
    if (data === null) return null;
    const found = deliveryFromRow(data as unknown as Row);
    return (await ownsSite(found.site_id)) ? found : null;
  }

  /**
   * Moves a delivery on, once. `next` answers null when the row is not in a state it starts from. A
   * claim counts an attempt and every other move changes the status, so the pair names one state.
   */
  async function move(
    column: 'id' | 'idempotency_key',
    value: string,
    next: (had: Delivery) => Delivery | null,
  ): Promise<DeliveryChange> {
    if (!(await on())) return { step: 'off' };
    const had = await delivery(column, value);
    if (had === null) return { step: 'not_found' };
    const to = next(had);
    if (to === null) return { step: 'unchanged', delivery: had };
    const { id, ...columns } = DeliverySchema.parse(to);
    if (!(await on())) return { step: 'off' };
    const { data, error } = await sb
      .from('incident_deliveries')
      .update(columns)
      .eq('id', id)
      .eq('account_id', accountId)
      .eq('status', had.status)
      .eq('attempts', had.attempts)
      .select('id');
    check('changing a delivery', error);
    if ((data ?? []).length > 0) return { step: 'changed', delivery: to };
    const now = await delivery('id', id);
    return now === null ? { step: 'not_found' } : { step: 'unchanged', delivery: now };
  }

  return {
    async sighted(cause, at, parts, source = null) {
      const answer = await see(cause, parts, source, (incidents, id) =>
        onSighting(incidents, cause, at, id),
      );
      return answer!;
    },

    async confirmed(sighting, read, parts, source = null) {
      let decided: ConfirmAnswer | undefined;
      const answer = await see(sighting.cause, parts, source, (incidents, id) => {
        decided = decideConfirm(sighting, read, incidents, id);
        return decided.outcome === 'confirmed' ? decided.answer : null;
      });
      if (answer === null) return decided!;
      if (answer.step === 'off' || answer.step === 'not_found') return { outcome: answer.step };
      return {
        outcome: 'confirmed',
        answer: answer as Exclude<SightingAnswer, { step: 'confirm' }>,
      };
    },

    acknowledge(incidentId, { seatId, at, note }) {
      const acknowledged_note = noteOf(note);
      return change(
        incidentId,
        (had) => {
          const next = acknowledge(had, at);
          if (next === had) return had;
          return { ...had, ...next, acknowledged_by: seatId, acknowledged_note };
        },
        seatId,
      );
    },

    accept(incidentId, { seatId, at, note }) {
      const accepted_note = noteOf(note);
      return change(
        incidentId,
        (had) => {
          const next = accept(had, at);
          if (next === had) return had;
          return { ...had, ...next, accepted_by: seatId, accepted_at: at, accepted_note };
        },
        seatId,
      );
    },

    recover: (incidentId, at) =>
      change(incidentId, (had) => {
        const next = recover(had, at);
        return next === had ? had : { ...had, ...next };
      }),

    supersede: (incidentId, at) =>
      change(incidentId, (had) => {
        const next = supersede(had, at);
        return next === had ? had : { ...had, ...next };
      }),

    incident: async (incidentId) => ((await on()) ? find(incidentId) : null),

    async incidents({ siteIds, after, limit = 50 } = {}) {
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE) {
        throw new RangeError(`incident store: a page is 1 to ${MAX_PAGE} incidents`);
      }
      if (!(await on())) return { incidents: [], next: null };
      const own = await pagedRows<{ id: string }>('incident store: reading the sites', (from, to) =>
        sb
          .from('sites')
          .select('id')
          .eq('account_id', accountId)
          .is('removed_at', null)
          .order('id')
          .range(from, to),
      );
      const wanted = siteIds === undefined ? null : new Set(siteIds);
      const sites = own.map((s) => s.id).filter((id) => wanted === null || wanted.has(id));

      // One more than the page says whether another follows.
      const found: StoredIncident[] = [];
      for (const list of inLists(sites)) {
        const read = () => sb.from('incidents').select(INCIDENT_COLUMNS).in('site_id', list);
        const pages = after
          ? [
              read().eq('opened_at', after.opened_at).gt('id', after.id),
              read().lt('opened_at', after.opened_at),
            ]
          : [read()];
        for (const page of pages) {
          const { data, error } = await page
            .order('opened_at', { ascending: false })
            .order('id')
            .limit(limit + 1);
          check('listing incidents', error);
          found.push(...((data ?? []) as unknown as Row[]).map(incidentFromRow));
        }
      }
      const incidents = found.sort(newestFirst).filter((_, i) => i < limit);
      const last = incidents[incidents.length - 1];
      return {
        incidents,
        next: found.length > limit && last ? { opened_at: last.opened_at, id: last.id } : null,
      };
    },

    async addDelivery(planned, outcome, at) {
      holdsNoDestination(planned);
      const row = deliveryRow(planned, outcome, at);
      if (!(await on())) return { step: 'off' };
      if (row.account_id !== accountId) return { step: 'not_found' };
      // The table pairs the site with the account, and not the incident with the site.
      const about =
        row.incident_id === null
          ? await ownsSite(row.site_id)
          : (await find(row.incident_id))?.site_id === row.site_id;
      if (!about) return { step: 'not_found' };
      if (!(await on())) return { step: 'off' };
      const { data, error } = await sb
        .from('incident_deliveries')
        .insert(row)
        .select(DELIVERY_COLUMNS)
        .maybeSingle();
      if (error?.code === UNIQUE_VIOLATION) {
        const had = await delivery('idempotency_key', row.idempotency_key);
        return had === null ? { step: 'not_found' } : { step: 'unchanged', delivery: had };
      }
      check('storing a delivery', error);
      return { step: 'changed', delivery: deliveryFromRow(data as unknown as Row) };
    },

    claim: (idempotencyKey, at) =>
      move('idempotency_key', idempotencyKey, (had) => {
        const due =
          had.status === 'pending'
            ? had.attempts === 0
            : had.status === 'failed' &&
              had.attempts < MAX_ATTEMPTS &&
              had.next_retry_at !== null &&
              instant(had.next_retry_at) <= instant(at);
        if (!due) return null;
        return {
          ...had,
          status: 'pending',
          attempts: had.attempts + 1,
          reason: null,
          http_status: null,
          error_code: null,
          next_retry_at: null,
          updated_at: at,
        };
      }),

    settle: (claimed, outcome, at) =>
      move('id', claimed.id, (had) => {
        if (had.status !== 'pending' || had.attempts === 0) return null;
        if (had.attempts !== claimed.attempts) return null;
        const failed = outcome.status === 'failed' ? outcome : null;
        return {
          ...had,
          status: outcome.status,
          reason: failed?.reason ?? null,
          http_status: outcome.http_status ?? null,
          provider_message_id: outcome.provider_message_id ?? null,
          error_code: failed?.error_code ?? null,
          next_retry_at: had.attempts < MAX_ATTEMPTS ? (failed?.next_retry_at ?? null) : null,
          sent_at: failed === null ? at : null,
          updated_at: at,
        };
      }),

    bounce: (deliveryId, at) =>
      move('id', deliveryId, (had) =>
        had.status === 'sent' && had.channel === 'email' ? bounced(had, at) : null,
      ),
  };
}
