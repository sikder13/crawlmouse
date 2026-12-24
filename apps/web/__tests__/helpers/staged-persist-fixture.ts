import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * TEST ONLY, AND TEMPORARY (issue #492). The staged-persist functions the application calls are in an
 * approved migration that is not in `infra/supabase/migrations` yet. Until a person adds it there,
 * the tests that persist a check apply its text from `scripts/db/fixtures`, a byte-for-byte copy of
 * `docs/db/e2-staged-persist.approved.sql` on the branch `docs/e2-approved-sql` (blob 5de56663).
 *
 * When the migration file lands, remove the SQL copy, this helper and each call of
 * `applyStagedPersist` (`git grep applyStagedPersist`; the PGlite port of
 * lib/v2/pipeline/test-support/pglite.ts applies it for the tests that only persist a check). It is
 * not part of `applyAllMigrations`, whose catalog tests read exactly the repository's migrations.
 */
const FIXTURE = fileURLToPath(
  new URL('../../../../scripts/db/fixtures/e2-staged-persist.approved.sql', import.meta.url),
);

export const stagedPersistSql = (): string => readFileSync(FIXTURE, 'utf8');

/** The functions of that migration the application calls (persist.ts), which a test database must have. */
export const STAGED_PERSIST_FUNCTIONS = [
  'stage_check_rows',
  'stage_check_text',
  'stage_check_row_slice',
  'clear_staged_check',
  'begin_staged_persist',
  'flush_check_chunk',
  'flush_check_row_slice',
  'flush_check_column',
  'finish_staged_check',
] as const;

/** Applies the approved SQL over the migrations; `exec` runs a text of several statements. */
export async function applyStagedPersist(db: {
  exec(sql: string): Promise<unknown>;
}): Promise<void> {
  await db.exec(stagedPersistSql());
}

/**
 * Throws, naming them, when the database `names` reads from lacks any staged-persist function: a
 * test over a database without them fails here and does not skip.
 */
export async function requireStagedPersist(
  names: (sql: string) => Promise<readonly { proname: string }[]>,
): Promise<void> {
  const found = new Set(
    (
      await names(
        `select p.proname::text as proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public'`,
      )
    ).map((r) => r.proname),
  );
  const missing = STAGED_PERSIST_FUNCTIONS.filter((f) => !found.has(f));
  if (missing.length > 0) {
    throw new Error(
      `the test database has no ${missing.join(', ')}: apply the staged-persist SQL (scripts/db/fixtures) after the migrations`,
    );
  }
}
