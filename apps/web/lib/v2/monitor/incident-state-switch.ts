/**
 * Whether a person may see and change stored incidents (issue #663). Two switches, each off unless
 * set, read apart: `V2_MONITORING_ENGINE` and `V2_INCIDENT_ALERTS`. Each reads `1` as on for everyone
 * and `preview` as on for an account with an active seat held by a user id in
 * `V2_SPRINT_PREVIEW_USERS`; anything else is off. The wiring is on only when both are, so one at `1`
 * and the other at `preview` is on for the preview accounts alone. While either is in preview, the
 * signed-in user's own id has to be in the list too.
 *
 * The incident storage part carries a check of the same two switches for its senders. This one is
 * kept apart so the two could be built at once; they are to become one (see the pull request).
 */
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { monitoringEngine, sprintPreviewUsers, type SprintSwitch } from '../sprint-flags';
import { engineOn } from './look-wiring';

type Env = Readonly<Record<string, string | undefined>>;

export interface IncidentSwitches {
  /** The environment the engine's switch and the preview list are read from. */
  env: Env;
  /** The value of `V2_INCIDENT_ALERTS`. */
  alerts: string | undefined;
}

/**
 * The two switches as this process has them.
 *
 * `V2_INCIDENT_ALERTS` is NOT READ YET, so everything here is off whatever it is set to. The app may
 * read a variable only once scripts/golive/env-classes.ts classes it, which the incident storage
 * part does. `alerts` is then the environment's own value, and incident-state-switch.test.ts fails
 * from the day the class is there until it is.
 */
export const incidentSwitches = (env: Env): IncidentSwitches => ({ env, alerts: undefined });

/** The environment with the incident switch where `sprint-flags` and `engineOn` read the engine's. */
const asEngine = ({ env, alerts }: IncidentSwitches): Env => ({
  ...env,
  V2_MONITORING_ENGINE: alerts,
});

/** The two switches together, before any account is known: the lower of the two. */
export function incidentSwitch(s: IncidentSwitches): SprintSwitch {
  const both = [monitoringEngine(s.env), monitoringEngine(asEngine(s))];
  if (both.includes('off')) return 'off';
  return both.includes('preview') ? 'preview' : 'on';
}

/** Whether the switches let this signed-in user in, before their account is known. */
export function incidentsOpenTo(s: IncidentSwitches, userId: string): boolean {
  const both = incidentSwitch(s);
  return both === 'on' || (both === 'preview' && sprintPreviewUsers(s.env).includes(userId));
}

/** Whether both switches are on for the account, and for this user of it. */
export async function incidentsOnFor(
  s: IncidentSwitches,
  sb: SupabaseClient,
  who: { accountId: string; userId: string },
): Promise<boolean> {
  if (!incidentsOpenTo(s, who.userId)) return false;
  return (
    (await engineOn(s.env, sb, who.accountId)) && (await engineOn(asEngine(s), sb, who.accountId))
  );
}
