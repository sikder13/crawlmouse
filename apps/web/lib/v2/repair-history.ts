/**
 * The repair-history switch (issue #627). V2_REPAIR_HISTORY=1 stores each fix's original failing pages
 * and what later checks say of them (pipeline/steps/history.ts), asks for those pages first on a
 * `fix_recheck`, and verifies a fix that has originals only when every one of them passed. Unset, or
 * any other value, a check is crawled, built and saved as before, with no read or write of the history.
 *
 * Read by the check's steps as they run (`StepDeps.env`), and passed into the engine as its input: the
 * engine and the crawl worker read no setting of their own. On for the value `1` only, whitespace
 * ignored, like CRAWL_PAUSED. Vercel applies a change on the next deployment. Not a NEXT_PUBLIC_
 * variable.
 *
 * It needs the tables `fix_originals` and `fix_rechecks`. Where they are missing, each check logs
 * `repair_history.failed` and is saved as with the switch off.
 */
type Env = Readonly<Record<string, string | undefined>>;

export function repairHistoryEnabled(env: Env = process.env): boolean {
  return env.V2_REPAIR_HISTORY?.trim() === '1';
}
