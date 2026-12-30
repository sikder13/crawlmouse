import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// schema tests in the pre-push gate (scripts/prepush.sh and scripts/schema-tests.mjs): a push that
// changes infra/supabase/migrations or infra/supabase/rollbacks runs the web and scripts tests that
// read the schema, even when no package file changed (#638), and says so in the summary block.

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]) {
  const r = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'T',
      GIT_AUTHOR_EMAIL: 't@example.com',
      GIT_COMMITTER_NAME: 'T',
      GIT_COMMITTER_EMAIL: 't@example.com',
    },
  });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

function write(root: string, file: string, text: string) {
  mkdirSync(path.join(root, path.dirname(file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
}

/**
 * A repository with main at a first commit and a branch checked out from it. It holds the real
 * prepush.sh and schema-tests.mjs, a stub check-specs.sh, and one schema test in each package: a
 * web test that reaches the migrations through a helper it imports, and a scripts test that names
 * the rollbacks directory itself. Neither package has a plain test that reads the schema.
 */
function repo() {
  const root = mkdtempSync(path.join(tmpdir(), 'prepush-schema-'));
  dirs.push(root);
  git(root, 'init', '-q', '-b', 'main');
  mkdirSync(path.join(root, 'scripts'));
  for (const f of ['prepush.sh', 'schema-tests.mjs'])
    copyFileSync(path.join(here, f), path.join(root, 'scripts', f));
  write(root, 'scripts/check-specs.sh', '#!/usr/bin/env bash\nexit 0\n');
  write(root, 'scripts/check-screen-pictures.mjs', 'process.exit(0);\n');
  write(root, 'infra/supabase/migrations/20260101000001_init.sql', 'create table a (id int);\n');
  write(root, 'infra/supabase/rollbacks/20260101000001_init.revert.sql', 'drop table a;\n');
  write(
    root,
    'apps/web/__tests__/helpers/pglite-migrations.ts',
    "export const MIGRATIONS_DIR = '../../../../infra/supabase/migrations';\n",
  );
  write(
    root,
    'apps/web/__tests__/tables.test.ts',
    "import { MIGRATIONS_DIR } from './helpers/pglite-migrations';\nexport { MIGRATIONS_DIR };\n",
  );
  write(root, 'apps/web/lib/plain.test.ts', 'export const a = 1;\n');
  write(
    root,
    'scripts/db/files.ts',
    "import { join } from 'node:path';\nexport const ROLLBACKS_DIR = join('infra', 'supabase', 'rollbacks');\n",
  );
  write(
    root,
    'scripts/db/rollback.test.ts',
    "import { ROLLBACKS_DIR } from './files';\nexport { ROLLBACKS_DIR };\n",
  );
  write(root, 'scripts/plain.test.ts', 'export const b = 2;\n');
  write(root, 'docs/notes.md', 'notes\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(root, 'checkout', '-q', '-b', 'work');
  return root;
}

/** A fake pnpm that records its arguments and succeeds. */
function fakePnpm() {
  const dir = mkdtempSync(path.join(tmpdir(), 'prepush-schema-pnpm-'));
  dirs.push(dir);
  const log = path.join(dir, 'calls.log');
  writeFileSync(log, '');
  const bin = path.join(dir, 'pnpm');
  writeFileSync(bin, `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> "${log}"\nexit 0\n`);
  chmodSync(bin, 0o755);
  return { dir, log };
}

function runGate(root: string) {
  const pnpm = fakePnpm();
  const r = spawnSync('bash', ['scripts/prepush.sh'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${pnpm.dir}:${process.env.PATH ?? ''}` },
  });
  const calls = spawnSync('cat', [pnpm.log], { encoding: 'utf8' })
    .stdout.split('\n')
    .filter(Boolean);
  return { status: r.status, out: `${r.stdout}${r.stderr}`, calls };
}

const schemaRuns = (calls: string[]) => calls.filter((c) => c.includes('vitest run'));

describe('schema-tests', () => {
  it('lists a test that reaches the migrations through an imported helper, and one that names the rollbacks', () => {
    const root = repo();
    const r = spawnSync('node', ['scripts/schema-tests.mjs'], { cwd: root, encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout.trim().split('\n')).toEqual([
      'web\t__tests__/tables.test.ts',
      'scripts\tdb/rollback.test.ts',
    ]);
  });

  it('lists every web and scripts test that failed on #638, whose only change was migrations and rollbacks', () => {
    const r = spawnSync('node', [path.join(here, 'schema-tests.mjs')], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    expect(r.status).toBe(0);
    const listed = new Set(r.stdout.trim().split('\n'));
    for (const f of [
      'web\t__tests__/v1-inventory.test.ts',
      'web\t__tests__/v2-003-check-tables.test.ts',
      'web\t__tests__/v2-003-contract-fixtures.test.ts',
      'web\t__tests__/v2-003-cross-account.test.ts',
      'web\t__tests__/v2-006b-data-foundations.test.ts',
      'web\t__tests__/v2-006d-contract-columns.test.ts',
      'web\t__tests__/v2-008-pipeline.test.ts',
      'web\t__tests__/v2-contract-guard.test.ts',
      'web\tapp/audit/[id]/_lib/real-data.test.tsx',
      'web\tlib/v2/pipeline/persist.test.ts',
      'web\tlib/v2/pipeline/recheck.test.ts',
      'web\tlib/v2/pipeline/round-trip.test.ts',
      'scripts\tdb/check.test.ts',
      'scripts\tdb/dry-run.test.ts',
      'scripts\tdb/production.test.ts',
    ]) {
      expect(listed, f).toContain(f);
    }
    expect(listed).not.toContain('scripts\tbacktest-diff.test.ts');
  });
});

describe('prepush unit tests', () => {
  it('runs the scripts suite, which classes each variable turbo.json lists, when turbo.json changes (#643)', () => {
    const root = repo();
    write(root, 'turbo.json', '{}\n');
    const r = runGate(root);
    expect(r.status, r.out).toBe(0);
    expect(r.calls).toContain('--filter @crawlmouse/scripts test');
    expect(r.out).toContain('unit tests [@crawlmouse/scripts]: PASS');
  });
});

describe('prepush schema tests', () => {
  it('does not run them, and says so, when no migration or rollback changed', () => {
    const root = repo();
    write(root, 'docs/notes.md', 'changed\n');
    const r = runGate(root);
    expect(r.status, r.out).toBe(0);
    expect(schemaRuns(r.calls)).toEqual([]);
    expect(r.out).toContain('schema tests [not run (no migration or rollback changed)]: PASS');
  });

  it('runs them when a new migration is added and no package file changed', () => {
    const root = repo();
    write(root, 'infra/supabase/migrations/20260102000001_next.sql', 'create table b (id int);\n');
    const r = runGate(root);
    expect(r.status, r.out).toBe(0);
    expect(schemaRuns(r.calls)).toEqual([
      '--filter @crawlmouse/web exec vitest run --maxWorkers=2 --minWorkers=1 __tests__/tables.test.ts',
      '--filter @crawlmouse/scripts exec vitest run --maxWorkers=2 --minWorkers=1 db/rollback.test.ts',
    ]);
    expect(r.out).toContain('unit tests [none (no package files changed)]: PASS');
    expect(r.out).toContain('schema tests [web 1 test file(s), scripts 1 test file(s)]: PASS');
  });

  it('runs them when only a rollback changed', () => {
    const root = repo();
    write(
      root,
      'infra/supabase/rollbacks/20260101000001_init.revert.sql',
      'drop table if exists a;\n',
    );
    git(root, 'commit', '-q', '-am', 'rollback');
    const r = runGate(root);
    expect(r.status, r.out).toBe(0);
    expect(schemaRuns(r.calls)).toHaveLength(2);
  });

  it('runs them when a migration is deleted', () => {
    const root = repo();
    rmSync(path.join(root, 'infra/supabase/migrations/20260101000001_init.sql'));
    git(root, 'commit', '-q', '-am', 'delete migration');
    const r = runGate(root);
    expect(r.status, r.out).toBe(0);
    expect(schemaRuns(r.calls)).toHaveLength(2);
  });

  it('does not run a package suite twice when that package also changed', () => {
    const root = repo();
    write(root, 'infra/supabase/migrations/20260102000001_next.sql', 'create table b (id int);\n');
    write(root, 'apps/web/lib/plain.test.ts', 'export const a = 2;\n');
    const r = runGate(root);
    expect(r.status, r.out).toBe(0);
    expect(r.calls).toContain('--filter @crawlmouse/web test');
    expect(schemaRuns(r.calls)).toEqual([
      '--filter @crawlmouse/scripts exec vitest run --maxWorkers=2 --minWorkers=1 db/rollback.test.ts',
    ]);
    expect(r.out).toContain('schema tests [web 1 (in whole suite), scripts 1 test file(s)]: PASS');
  });

  it('fails the gate when a schema test fails', () => {
    const root = repo();
    write(root, 'infra/supabase/migrations/20260102000001_next.sql', 'create table b (id int);\n');
    const pnpm = fakePnpm();
    writeFileSync(
      path.join(pnpm.dir, 'pnpm'),
      `#!/usr/bin/env bash\ncase "$*" in *"vitest run"*) exit 1 ;; esac\nexit 0\n`,
    );
    const r = spawnSync('bash', ['scripts/prepush.sh'], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${pnpm.dir}:${process.env.PATH ?? ''}` },
    });
    expect(r.status).not.toBe(0);
    expect(`${r.stdout}${r.stderr}`).not.toContain('PREPUSH GATE PASSED');
  });
});
