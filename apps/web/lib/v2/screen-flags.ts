/**
 * The switches of issue #647's screens, each off unless its variable is set, so a deploy that carries
 * the code shows the current screens until the owner sets it. Read per request.
 *
 * The Today board's and the proof reports' data is `lib/fixtures/v2` until the look, incident and
 * delivery records are wired: a switch turned on before that shows the boards' example clients.
 * Per-client routing reads and saves the account's own records.
 */
import { agencyToday, sprintPreviewUsers } from './sprint-flags';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * The Today board on /agency, and per-client routing on Settings › Integrations and its API: `1` for
 * everyone, `preview` for a caller whose own user id is in V2_SPRINT_PREVIEW_USERS.
 */
export function agencyTodayOn(userId: string, env: Env = process.env): boolean {
  const state = agencyToday(env);
  return state === 'on' || (state === 'preview' && sprintPreviewUsers(env).includes(userId));
}

/** The proof reports list on /reports, and the proof report it opens. */
export function proofReportsOn(env: Env = process.env): boolean {
  return env.V2_PROOF_REPORTS_V1?.trim() === '1';
}
