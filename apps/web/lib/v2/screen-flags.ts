/**
 * The switches of issue #647's screens, each off unless its variable is `1`, so a deploy that carries
 * the code shows the current screens until the owner sets it. Read per request.
 *
 * Both screens' data is `lib/v2/board-fixtures` until the look, incident and delivery records are
 * wired: a switch turned on before that shows every account the boards' example clients.
 */
type Env = Readonly<Record<string, string | undefined>>;

/** The Today board on /agency, and per-client routing on Settings › Integrations. */
export function agencyTodayOn(env: Env = process.env): boolean {
  return env.V2_AGENCY_TODAY?.trim() === '1';
}

/** The proof reports list on /reports, and the proof report it opens. */
export function proofReportsOn(env: Env = process.env): boolean {
  return env.V2_PROOF_REPORTS_V1?.trim() === '1';
}
