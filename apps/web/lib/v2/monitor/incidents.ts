/**
 * The incident state machine (S-645). Pure: each function takes the site's incidents and answers with
 * the next state; the caller stores it. Called by nothing yet.
 *
 * - One open incident per site and cause key. While it is open, a look that sees the same cause moves
 *   `last_seen_at` and sends nothing.
 * - An urgent cause does not open at its first sighting: `onSighting` answers `confirm`, and the
 *   2-minute confirm read (confirm-read.ts) opens it.
 * - "I'm on it" acknowledges (`acknowledge`). "This is intended" closes with `accepted` (`accept`),
 *   and the same cause key then opens nothing. A cause key names one cause, so a cause that changed
 *   has another key, and opens.
 * - An incident whose cause is gone closes with `recovered` (`recover`). Recovered is a kind of
 *   message (delivery-rules.ts), not a level.
 * - An incident that another takes the place of closes with `superseded` (`supersede`). Nobody said
 *   its cause is intended and the cause has not ended, so it stops no repeat and sends no recovery.
 */

export const LEVELS = ['urgent', 'worth_knowing', 'for_the_record'] as const;
export type Level = (typeof LEVELS)[number];

export const LEVEL_LABELS: Readonly<Record<Level, string>> = {
  urgent: 'Urgent',
  worth_knowing: 'Worth knowing',
  for_the_record: 'For the record',
};

/**
 * The incident page's query parameter that says which action a message's link asks the reader to
 * confirm: `/alerts/<id>?confirm=acknowledge` for "I'm on it", `?confirm=intended` for "This is
 * intended". It only names the question; the signed-in reader answers it on the page.
 */
export const CONFIRM_PARAM = 'confirm';
export const CONFIRM_ACTIONS = { acknowledge: 'acknowledge', intended: 'intended' } as const;
export type ConfirmAction = (typeof CONFIRM_ACTIONS)[keyof typeof CONFIRM_ACTIONS];

/** `public.incidents.close_reason`. */
export type CloseReason = 'recovered' | 'accepted' | 'superseded';

/** What a look saw: one cause on one site. */
export interface Cause {
  site_id: string;
  cause_key: string;
  level: Level;
}

export interface Incident extends Cause {
  id: string;
  opened_at: string;
  last_seen_at: string;
  /** When someone said "I'm on it"; null until then. */
  acknowledged_at: string | null;
  closed_at: string | null;
  /** Null while the incident is open. */
  close_reason: CloseReason | null;
}

export type SightingAnswer =
  /** A new incident: store it and send its message (delivery-rules.ts). */
  | { step: 'open'; incident: Incident }
  /** Already open: store the later `last_seen_at`; nothing is sent. */
  | { step: 'still_open'; incident: Incident }
  /** Someone said this cause is intended: nothing opens. */
  | { step: 'accepted' }
  /** Urgent and seen once: take the confirm read first (confirm-read.ts). */
  | { step: 'confirm' };

const sameCause = (a: Cause, b: Cause) => a.site_id === b.site_id && a.cause_key === b.cause_key;

const later = (a: string, b: string) => (Date.parse(b) > Date.parse(a) ? b : a);

/** The open incident for this site and cause key, or null. */
export function openIncident(incidents: readonly Incident[], cause: Cause): Incident | null {
  return incidents.find((i) => sameCause(i, cause) && i.closed_at === null) ?? null;
}

const isAccepted = (incidents: readonly Incident[], cause: Cause): boolean =>
  incidents.some((i) => sameCause(i, cause) && i.close_reason === 'accepted');

/** What a sighting does once nothing more needs confirming. `id` names the incident if one opens. */
function settle(
  incidents: readonly Incident[],
  cause: Cause,
  at: string,
  id: string,
): Exclude<SightingAnswer, { step: 'confirm' }> {
  const open = openIncident(incidents, cause);
  if (open !== null) {
    return {
      step: 'still_open',
      incident: { ...open, last_seen_at: later(open.last_seen_at, at) },
    };
  }
  if (isAccepted(incidents, cause)) return { step: 'accepted' };
  return {
    step: 'open',
    incident: {
      id,
      site_id: cause.site_id,
      cause_key: cause.cause_key,
      level: cause.level,
      opened_at: at,
      last_seen_at: at,
      acknowledged_at: null,
      closed_at: null,
      close_reason: null,
    },
  };
}

/** A look saw `cause` at `at`. An urgent cause that would open an incident is confirmed first. */
export function onSighting(
  incidents: readonly Incident[],
  cause: Cause,
  at: string,
  id: string,
): SightingAnswer {
  const answer = settle(incidents, cause, at, id);
  return answer.step === 'open' && cause.level === 'urgent' ? { step: 'confirm' } : answer;
}

/**
 * A confirm read saw `cause` again at `at`; confirm-read.ts calls this. The incidents are read again
 * here, so one opened or accepted during the two minutes is not opened a second time.
 */
export function onConfirmed(
  incidents: readonly Incident[],
  cause: Cause,
  at: string,
  id: string,
): Exclude<SightingAnswer, { step: 'confirm' }> {
  return settle(incidents, cause, at, id);
}

/** "I'm on it". The first time stands; a closed incident is left as it is. */
export function acknowledge(incident: Incident, at: string): Incident {
  if (incident.closed_at !== null || incident.acknowledged_at !== null) return incident;
  return { ...incident, acknowledged_at: at };
}

const close = (incident: Incident, at: string, reason: CloseReason): Incident =>
  incident.closed_at === null ? { ...incident, closed_at: at, close_reason: reason } : incident;

/** "This is intended". A closed incident is left as it is. */
export const accept = (incident: Incident, at: string): Incident => close(incident, at, 'accepted');

/** The cause is gone. A closed incident is left as it is. */
export const recover = (incident: Incident, at: string): Incident =>
  close(incident, at, 'recovered');

/** Another incident takes its place. A closed incident is left as it is. */
export const supersede = (incident: Incident, at: string): Incident =>
  close(incident, at, 'superseded');
