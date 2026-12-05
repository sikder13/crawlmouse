import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { failed, formatResults, runChecks } from './check';
import { connect, connectionLevelFailure, openReady, readOnlyApi, type Db } from './db';
import { listMigrations, rollbackPath, sha256, type MigrationFile } from './files';
import { formatFingerprint, readFingerprint } from './fingerprint';
import { diffHistory, formatDiff, readHistory } from './history';
import {
  DB_OPS_LOCK_KEY,
  migrationForRollback,
  newestFirstGuard,
  revert,
  rollbackOrderProblem,
} from './rollback';
import {
  digests,
  filesTable,
  parseSummary,
  publish,
  renderDryRun,
  type DryRunSummary,
} from './summary';
import { ManagementApi } from './supabase-api';
import { dbPush } from './supabase-cli';
import { PRODUCTION_REF, assertAllowed } from './target';

/**
 * The production side of the workflows.
 *
 *   plan      db-apply-prod.yml, before the apply job, read-only: production's pending files,
 *             checked against the passed dry run of the pull request; writes the manifest the apply
 *             must match.
 *   apply     db-apply-prod.yml, after the plan passed: re-checks the manifest against the checked-out
 *             files and against production, and production's fingerprint against the plan's; runs
 *             `supabase db push`, the checks and the fingerprint.
 *   rollback-plan  db-rollback-prod.yml, before the rollback job, read-only: the rollback file's sha256
 *             and that production records its migration as applied.
 *   rollback  db-rollback-prod.yml, after the plan passed: requires the planned sha256, runs the
 *             rollback file, then the checks and the fingerprint.
 *
 *   tsx scripts/db/production.ts plan --yes-production --dry-run-summary <json> \
 *     --manifest-out <json> --production-out <json>
 *   tsx scripts/db/production.ts apply --yes-production --manifest <json> --expect-production <json>
 *   tsx scripts/db/production.ts rollback-plan --yes-production --file <file> --sha-out <path>
 *   tsx scripts/db/production.ts rollback --yes-production --file <file> --expect-sha256 <sha>
 */

export type Manifest = Array<{ file: string; sha256: string }>;

const asManifest = (files: MigrationFile[]): Manifest =>
  files.map((f) => ({ file: f.file, sha256: f.sha256 }));

/**
 * Why production's fingerprint `now` is not the one `who` read (`expected`, md5 per section);
 * empty when it is.
 */
export function driftProblems(
  expected: Record<string, string>,
  now: Record<string, string>,
  who: string,
): string[] {
  if (Object.keys(expected).length === 0) return [`${who} recorded no fingerprint of production`];
  const sections = [...new Set([...Object.keys(expected), ...Object.keys(now)])].sort();
  return sections
    .filter((s) => expected[s] !== now[s])
    .map((s) => `production's ${s} section changed since ${who} read it`);
}

/**
 * What to do when a dry run missed a pending file. `dry_run_pr` names one pull request, and a pull
 * request's dry run applies the files pending in its own tree, so two migration PRs that each ran
 * before the other merged cannot pass under either number.
 */
export const oneDryRun = (pending: readonly MigrationFile[]): string =>
  `one dry run must apply all ${pending.length} pending files (${pending
    .map((f) => f.file)
    .join(', ')}): open a pull request from main that touches infra/supabase or scripts/db, ` +
  'check that its dry run lists them all, merge it, and give its number as dry_run_pr';

/**
 * Why the dry run does not cover the pending files; empty when it does. `productionNow` is
 * production's fingerprint as read by the plan: a section that changed since the dry run read it
 * means the dry run tested a different production.
 */
export function gateProblems(
  pending: MigrationFile[],
  summary: DryRunSummary,
  productionNow: Record<string, string>,
): string[] {
  const problems: string[] = [];
  if (summary.passed !== true) problems.push('the dry run did not pass');
  problems.push(...driftProblems(summary.production, productionNow, 'the dry run'));
  const tested = new Map(summary.files.map((f) => [f.file, f.sha256]));
  let missed = false;
  for (const f of pending) {
    const sha = tested.get(f.file);
    if (sha === undefined) {
      missed = true;
      problems.push(`${f.file} was not in the dry run`);
    } else if (sha !== f.sha256)
      problems.push(`${f.file} differs from the bytes the dry run applied`);
  }
  if (missed) problems.push(oneDryRun(pending));
  return problems;
}

/** Why the files about to be applied are not the approved manifest; empty when they are. */
export function manifestProblems(manifest: Manifest, pending: MigrationFile[]): string[] {
  const expected = JSON.stringify(manifest);
  const actual = JSON.stringify(asManifest(pending));
  return expected === actual
    ? []
    : [
        `the pending files are not the approved manifest\napproved: ${expected}\nnow:      ${actual}`,
      ];
}

async function pendingOnProduction(token: string): Promise<MigrationFile[]> {
  const files = listMigrations();
  const db = readOnlyApi(PRODUCTION_REF, token);
  const diff = diffHistory(files, await readHistory(db));
  if (diff.misversioned.length + diff.orphans.length + diff.withoutStatements.length > 0) {
    throw new Error(
      `production's history needs the repair in docs/ops/db-migrations.md\n${formatDiff(diff)}`,
    );
  }
  return diff.unrecorded;
}

async function plan(
  token: string,
  summaryPath: string,
  manifestOut: string,
  productionOut: string,
): Promise<void> {
  const pending = await pendingOnProduction(token);
  const summary = parseSummary(readFileSync(summaryPath, 'utf8'));
  const productionNow =
    pending.length > 0 ? digests(await readFingerprint(readOnlyApi(PRODUCTION_REF, token))) : {};
  const problems = pending.length > 0 ? gateProblems(pending, summary, productionNow) : [];
  writeFileSync(manifestOut, JSON.stringify(asManifest(pending)));
  writeFileSync(productionOut, JSON.stringify(productionNow));
  publish(
    [
      `### Pending on production (${PRODUCTION_REF})`,
      '',
      filesTable(asManifest(pending)),
      '',
      renderDryRun(summary),
      ...(problems.length > 0
        ? ['', '**The gate refuses:**', ...problems.map((p) => `- ${p}`)]
        : []),
    ].join('\n'),
  );
  if (problems.length > 0) throw new Error(`the gate refuses:\n${problems.join('\n')}`);
}

/** The steps of a production apply, injected so their order can be tested. */
export interface ApplySteps {
  /**
   * Takes the advisory lock a production rollback waits for; returns its release, which throws if
   * the lock was no longer held.
   */
  lock(): Promise<() => Promise<void>>;
  pending(): Promise<MigrationFile[]>;
  fingerprint(): Promise<Record<string, string>>;
  /** The files `supabase db push --dry-run` lists. */
  listed(): Promise<string[]>;
  push(): Promise<void>;
  /** The versions production's history records, read on a connection other than the lock's. */
  recorded(): Promise<string[]>;
  /** The pids holding the advisory lock, read on a connection other than the lock's. */
  lockHolders(): Promise<number[]>;
}

export interface ApplyResult {
  /** False when nothing was pending. */
  applied: boolean;
  /**
   * The lock's connection was closed by the time the push returned, and the recovery below found
   * every manifest file recorded and the lock free.
   */
  lockConnectionClosed: boolean;
}

/**
 * The lock's connection failed rather than the unlock statement: the other end closed it
 * (postgres.js's CONNECTION_CLOSED, the pooler's in run 47544052739) or another connection-level
 * failure (`CONNECTION_LEVEL_CODES` in db.ts).
 */
export const connectionClosed = connectionLevelFailure;

/**
 * Where `pg_advisory_lock(bigint)` puts its key in `pg_locks`: the high 32 bits in `classid`, the
 * low 32 in `objid`, with `objsubid` 1 (the two-int4 form uses 2).
 */
export function advisoryLockIds(key: number): { classid: number; objid: number } {
  if (!Number.isSafeInteger(key) || key < 0) {
    throw new Error(`${key} is not a non-negative safe integer`);
  }
  return { classid: Math.floor(key / 2 ** 32), objid: key % 2 ** 32 };
}

const DB_OPS_LOCK_IDS = advisoryLockIds(DB_OPS_LOCK_KEY);

/** The sessions holding DB_OPS_LOCK_KEY. No parameters: the read-only Management API takes none. */
export const LOCK_HOLDERS =
  "select pid from pg_catalog.pg_locks where locktype = 'advisory' " +
  `and classid = ${DB_OPS_LOCK_IDS.classid} and objid = ${DB_OPS_LOCK_IDS.objid} ` +
  'and objsubid = 1 and granted order by pid';

export async function lockHolders(db: Db): Promise<number[]> {
  return (await db.query<{ pid: number }>(LOCK_HOLDERS)).map((r) => Number(r.pid));
}

export async function recordedVersions(db: Db): Promise<string[]> {
  return (await readHistory(db)).map((r) => r.version);
}

/**
 * Takes the session lock on `conn` and returns its release, which unlocks explicitly on the same
 * connection: a pooler that keeps the server connection after the client leaves must not keep the
 * lock with it. The release closes `conn`.
 */
export async function sessionLock(conn: Db): Promise<() => Promise<void>> {
  await conn.query('select pg_advisory_lock($1)', [DB_OPS_LOCK_KEY]);
  return async () => {
    try {
      const [row] = await conn.query<{ released: boolean }>(
        'select pg_advisory_unlock($1) as released',
        [DB_OPS_LOCK_KEY],
      );
      if (row?.released !== true) {
        throw new Error(
          'the advisory lock was not held at the end of the push; a rollback may have run during it',
        );
      }
    } finally {
      await conn.close();
    }
  };
}

/** The owner's next step when a session still holds the lock; null when none does. */
function heldBy(pids: number[]): string | null {
  if (pids.length === 0) return null;
  return (
    `the advisory lock ${DB_OPS_LOCK_KEY} is still held by pid ${pids.join(', ')}, so a ` +
    'production rollback would wait for it and fail. End it in the SQL editor, after checking ' +
    `that no apply is running: ${pids.map((p) => `select pg_terminate_backend(${p});`).join(' ')}`
  );
}

/**
 * The release failed because the lock's connection was closed. The push has run by then, so the
 * apply stands if production records every manifest file and no session holds the lock; otherwise
 * it fails, naming what is wrong.
 */
async function afterLockConnectionClosed(
  manifest: Manifest,
  steps: ApplySteps,
  closedErr: Error,
  log: (line: string) => void,
): Promise<void> {
  const recorded = new Set(await steps.recorded());
  const missing = manifest.filter((m) => !recorded.has(m.file.slice(0, 14)));
  const problems = [
    ...(missing.length > 0
      ? [`production's history does not record ${missing.map((m) => m.file).join(', ')}`]
      : []),
    ...[heldBy(await steps.lockHolders())].filter((p): p is string => p !== null),
  ];
  const what = `the connection holding the advisory lock closed after the push (${closedErr.message})`;
  if (problems.length > 0) throw new Error(`${what}; ${problems.join('; ')}`);
  log(`${what}; production records every manifest file and no session holds the lock`);
}

/**
 * Takes the lock first and holds it to the end of the push, so every check below reads production
 * as the push will find it: a rollback cannot commit between a check and the push. `applied` is
 * false when nothing is pending.
 */
export async function applyUnderLock(
  manifest: Manifest,
  planned: Record<string, string>,
  steps: ApplySteps,
  log: (line: string) => void = console.error,
): Promise<ApplyResult> {
  const release = await steps.lock();
  let applied: boolean;
  try {
    applied = await checkAndPush(manifest, planned, steps);
  } catch (err) {
    // The refusal or the push failure is the error to report; a failed release is logged, with
    // the session still holding the lock when its connection was closed.
    await release().catch(async (releaseErr: unknown) => {
      log(`releasing the lock also failed: ${String(releaseErr)}`);
      if (!connectionClosed(releaseErr)) return;
      const held = await steps.lockHolders().then(heldBy, (e: unknown) => {
        return `could not read who holds the advisory lock: ${String(e)}`;
      });
      if (held) log(held);
    });
    throw err;
  }
  try {
    await release();
  } catch (err) {
    if (!connectionClosed(err)) throw err;
    await afterLockConnectionClosed(manifest, steps, err as Error, log);
    return { applied, lockConnectionClosed: true };
  }
  return { applied, lockConnectionClosed: false };
}

async function checkAndPush(
  manifest: Manifest,
  planned: Record<string, string>,
  steps: ApplySteps,
): Promise<boolean> {
  const problems = manifestProblems(manifest, await steps.pending());
  if (problems.length > 0) throw new Error(problems.join('\n'));
  if (manifest.length === 0) return false;
  // Production may have changed since the plan read it (a manual run, another apply): it must still be
  // what the plan read.
  const drift = driftProblems(planned, await steps.fingerprint(), 'the plan');
  if (drift.length > 0) throw new Error(drift.join('\n'));
  const listed = await steps.listed();
  const expected = manifest.map((m) => m.file);
  if (listed.join(',') !== expected.join(',')) {
    throw new Error(`the CLI would push [${listed.join(', ')}], not [${expected.join(', ')}]`);
  }
  await steps.push();
  return true;
}

async function apply(
  token: string,
  password: string,
  manifestPath: string,
  productionPath: string,
): Promise<void> {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest;
  const planned = JSON.parse(readFileSync(productionPath, 'utf8')) as Record<string, string>;
  const url = await new ManagementApi(token).poolerUrl(PRODUCTION_REF, password);
  const { applied, lockConnectionClosed } = await applyUnderLock(manifest, planned, {
    // A connection of its own, holding a session lock (sessionLock).
    lock: () => sessionLock(connect(url, { recycle: false })),
    pending: () => pendingOnProduction(token),
    fingerprint: async () => digests(await readFingerprint(readOnlyApi(PRODUCTION_REF, token))),
    listed: async () => (await dbPush(url, { dryRun: true })).files,
    push: async () => {
      await dbPush(url, { dryRun: false });
    },
    recorded: () => recordedVersions(readOnlyApi(PRODUCTION_REF, token)),
    lockHolders: () => lockHolders(readOnlyApi(PRODUCTION_REF, token)),
  });
  if (!applied) {
    publish('### Nothing to apply\n\nProduction has no pending migration files.');
    return;
  }
  const closedNote = lockConnectionClosed
    ? '\n\nThe connection holding the advisory lock closed after the push. Read through the ' +
      'read-only Management API: the history records every file below, and no session holds the lock.'
    : '';
  await report(
    () => connect(url),
    `### Applied to production (${PRODUCTION_REF})${closedNote}\n\n${filesTable(manifest)}`,
  );
}

/**
 * Before the rollback job: the rollback file's sha256, and that production records its migration as
 * applied. Writes the sha256 to `shaOut` for the rollback job to require.
 */
async function rollbackPlan(token: string, file: string, shaOut: string): Promise<void> {
  const migration = migrationForRollback(file);
  const rows = await readHistory(readOnlyApi(PRODUCTION_REF, token));
  const problem = rollbackOrderProblem(
    migration.version,
    rows.map((r) => r.version),
  );
  if (problem) throw new Error(problem);
  const sha = sha256(readFileSync(rollbackPath(migration), 'utf8'));
  writeFileSync(shaOut, sha);
  publish(
    [
      `### Rollback requested on production (${PRODUCTION_REF})`,
      '',
      filesTable([
        { file, sha256: sha },
        { file: migration.file, sha256: migration.sha256 },
      ]),
      '',
      `The rollback job runs \`${file}\` (first row) and deletes the history row of \`${migration.file}\`, in one transaction.`,
    ].join('\n'),
  );
}

async function rollback(
  token: string,
  password: string,
  file: string,
  expectedSha: string,
): Promise<void> {
  const migration = migrationForRollback(file);
  const sha = sha256(readFileSync(rollbackPath(migration), 'utf8'));
  if (sha !== expectedSha) {
    throw new Error(`${file} has sha256 ${sha}, not the approved ${expectedSha}`);
  }
  const url = await new ManagementApi(token).poolerUrl(PRODUCTION_REF, password);
  const db = connect(url);
  try {
    await revert(db, [migration], console.log, newestFirstGuard);
  } finally {
    await db.close();
  }
  await report(
    () => connect(url),
    `### Rolled back on production (${PRODUCTION_REF})\n\n\`${file}\` reverted \`${migration.file}\`.`,
  );
}

/**
 * Runs the checks and the fingerprint, writes both to the job summary, and fails on a check. It runs
 * right after a push or a rollback, when the pooler can refuse a new session for a moment (run
 * 47548909841), so its connection comes from openReady, which retries only the probe.
 */
export async function report(
  open: () => Db,
  heading: string,
  {
    sleep,
    log = console.log,
    write = (markdown: string) => publish(markdown),
  }: {
    sleep?: (ms: number) => Promise<void>;
    log?: (line: string) => void;
    write?: (markdown: string) => void;
  } = {},
): Promise<void> {
  const db = await openReady(open, { sleep, log });
  try {
    const results = await runChecks(db);
    const fp = await readFingerprint(db);
    write(
      [
        heading,
        '',
        '```',
        formatResults(results),
        '```',
        '',
        'Fingerprint:',
        '',
        '```',
        formatFingerprint(fp),
        '```',
      ].join('\n'),
    );
    if (failed(results)) throw new Error(`the checks fail\n${formatResults(results)}`);
  } finally {
    await db.close();
  }
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'yes-production': { type: 'boolean', default: false },
      'dry-run-summary': { type: 'string', default: '' },
      'manifest-out': { type: 'string', default: '' },
      'production-out': { type: 'string', default: '' },
      'expect-production': { type: 'string', default: '' },
      manifest: { type: 'string', default: '' },
      file: { type: 'string', default: '' },
      'sha-out': { type: 'string', default: '' },
      'expect-sha256': { type: 'string', default: '' },
    },
  });
  assertAllowed(PRODUCTION_REF, values['yes-production']);
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  if (!token) throw new Error('SUPABASE_ACCESS_TOKEN is not set');
  const [command] = positionals;
  if (command === 'plan') {
    await plan(token, values['dry-run-summary'], values['manifest-out'], values['production-out']);
  } else if (command === 'rollback-plan') {
    await rollbackPlan(token, values.file, values['sha-out']);
  } else if (command === 'apply' || command === 'rollback') {
    const password = process.env.SUPABASE_DB_PASSWORD;
    if (!password) throw new Error('SUPABASE_DB_PASSWORD is not set');
    if (command === 'apply')
      await apply(token, password, values.manifest, values['expect-production']);
    else await rollback(token, password, values.file, values['expect-sha256']);
  } else {
    throw new Error('usage: production.ts plan|apply|rollback-plan|rollback --yes-production ...');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
