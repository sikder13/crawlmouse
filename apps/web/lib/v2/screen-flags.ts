/**
 * The switches of issue #647's screens, each off unless its variable is set, so a deploy that carries
 * the code shows the current screens until the owner sets it. Read per request.
 *
 * The Today board, the proof reports and per-client routing read the account's own records, and routing
 * saves them.
 */
import { isCrawlPaused } from '../crawl-pause';
import type { Tier } from '../entitlement-v2';
import {
  agencyToday,
  incidentSwitches,
  monitoringEngine,
  sprintPreviewUsers,
} from './sprint-flags';
import { monitoringUiOn } from './sprint-switch';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * The Today board on /agency, and per-client routing on Settings › Integrations and its API: `1` for
 * everyone, `preview` for a caller whose own user id is in V2_SPRINT_PREVIEW_USERS.
 */
export function agencyTodayOn(userId: string, env: Env = process.env): boolean {
  const state = agencyToday(env);
  return state === 'on' || (state === 'preview' && sprintPreviewUsers(env).includes(userId));
}

/**
 * Whether monitoring looks run now for the account the caller acts in, as far as the caller's own id
 * says: `preview` runs them for an account that a listed user sits on (`engineOn`, monitor/look-wiring.ts),
 * so a caller who is not listed is answered false on an account that has one.
 */
export function looksRunFor(userId: string, env: Env = process.env): boolean {
  const state = monitoringEngine(env);
  if (isCrawlPaused(env)) return false;
  return state === 'on' || (state === 'preview' && sprintPreviewUsers(env).includes(userId));
}

/**
 * Whether the Today board offers "Check now" (`POST /api/sites/[id]/manual-look`): the monitoring
 * screens are on for the caller, looks run for them, and the account is on a paid plan. Every role may ask,
 * for the sites its seat covers, as for a re-check (`POST /api/sites/[id]/checks`); the board lists no
 * other site. The route decides again.
 */
export function manualLooksFor(
  { userId, tier }: { userId: string; tier: Tier },
  env: Env = process.env,
): boolean {
  return tier !== 'free' && monitoringUiOn(userId, env) && looksRunFor(userId, env);
}

/** Whether the caller's account has incidents to show: while it has none, none is read. */
export function incidentsOnFor(userId: string, env: Env = process.env): boolean {
  const state = incidentSwitches(env);
  return state === 'on' || (state === 'preview' && sprintPreviewUsers(env).includes(userId));
}

/** The proof reports list on /reports, and the proof report it opens. */
export function proofReportsOn(env: Env = process.env): boolean {
  return env.V2_PROOF_REPORTS_V1?.trim() === '1';
}
