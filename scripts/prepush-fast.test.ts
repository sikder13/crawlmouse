import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// The fast pre-push gate (`pnpm prepush:fast`: scripts/prepush.sh --fast and scripts/fast-tests.mjs).
// Each case runs the real scripts in a small repository. pnpm is a fake that records its calls, and
// the related tests are selected by the real Vitest.

const here = path.dirname(fileURLToPath(import.meta.url));
const TIMEOUT = 60_000;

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
}

function write(root: string, file: string, text: string) {
  mkdirSync(path.join(root, path.dirname(file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
}

const SECURITY = [
  '__tests__/security/access-matrix.test.ts',
  '__tests__/security/ci-workflow.test.ts',
  '__tests__/security/extra.test.ts',
  '__tests__/security/route-policy.test.ts',
];
const WEB_SWEEPS = [
  '__tests__/identify-person-mount.test.ts',
  ...SECURITY,
  'lib/v2/view/rail-developer-sweep.test.ts',
];
const SCRIPTS_SWEEPS = ['golive/env-scan.test.ts', 'golive/uses-classes.test.ts'];
const TIMER = 'src/timer.test.ts';

const FILES: Record<string, string> = {
  '.gitignore': 'node_modules\n',
  'scripts/check-specs.sh': '#!/usr/bin/env bash\necho specs-ran\n',
  'scripts/check-screen-pictures.mjs': "console.log('pictures-ran', process.argv.length);\n",
  'packages/engine/package.json': JSON.stringify({
    type: 'module',
    scripts: { 'test:timers': `vitest run --no-file-parallelism ${TIMER}` },
  }),
  'packages/engine/src/shared.ts': 'export const shared = 1;\n',
  'packages/engine/src/clock.ts': 'export const clock = 1;\n',
  'packages/engine/src/shared.test.ts': "import { shared } from './shared';\nshared;\n",
  'packages/engine/src/other.test.ts': 'export {};\n',
  [`packages/engine/${TIMER}`]: "import { clock } from './clock';\nclock;\n",
  'apps/web/package.json': '{ "type": "module" }\n',
  'apps/web/lib/uses-shared.ts': "export { shared } from '../../../packages/engine/src/shared';\n",
  'apps/web/lib/uses-shared.test.ts': "import { shared } from './uses-shared';\nshared;\n",
  'apps/web/lib/gone.ts': 'export const gone = 1;\n',
  'apps/web/lib/gone-user.test.ts': "const load = () => import('./gone');\nload;\n",
  'apps/web/lib/plain.test.ts': 'export {};\n',
  'apps/web/__tests__/tables.test.ts': "export const dir = 'infra/supabase/migrations';\n",
  'scripts/golive/env-classes.ts': 'export const ENV = {};\n',
  'scripts/golive/env-scan.test.ts': "import { ENV } from './env-classes';\nENV;\n",
  'scripts/golive/uses-classes.test.ts': "import { ENV } from './env-classes';\nENV;\n",
  // Names the module in a string without importing it, so it is not a sweep test.
  'scripts/golive/quotes-classes.test.ts':
    'export const text = "import { ENV } from \'./env-classes\';";\n',
  'scripts/db/rollback.test.ts': "export const dir = 'infra/supabase/rollbacks';\n",
  'infra/supabase/migrations/1_init.sql': 'create table a (id int);\n',
  'infra/supabase/rollbacks/1_init.revert.sql': 'drop table a;\n',
  'infra/supabase/email-templates/signup.html': '<p>hi</p>\n',
  'docs/notes.md': 'notes\n',
};
for (const f of WEB_SWEEPS) FILES[`apps/web/${f}`] = 'export {};\n';

/** The fixture repository: origin/main at one commit, and a branch checked out from it. */
function repo() {
  const root = mkdtempSync(path.join(tmpdir(), 'prepush-fast-'));
  dirs.push(root);
  git(root, 'init', '-q', '-b', 'main');
  for (const [file, text] of Object.entries(FILES)) write(root, file, text);
  for (const f of ['prepush.sh', 'schema-tests.mjs', 'fast-tests.mjs'])
    copyFileSync(path.join(here, f), path.join(root, 'scripts', f));
  mkdirSync(path.join(root, 'scripts/node_modules'));
  symlinkSync(
    path.join(here, 'node_modules/vitest'),
    path.join(root, 'scripts/node_modules/vitest'),
  );
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(root, 'checkout', '-q', '-b', 'work');
  return root;
}

/** Runs the gate with a fake pnpm that fails any call whose arguments contain `failOn`. */
function runGate(root: string, args: string[] = ['--fast'], failOn = '') {
  const bin = mkdtempSync(path.join(tmpdir(), 'prepush-fast-pnpm-'));
  dirs.push(bin);
  const log = path.join(bin, 'calls.log');
  writeFileSync(log, '');
  writeFileSync(
    path.join(bin, 'pnpm'),
    `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> "${log}"\n` +
      (failOn ? `case "$*" in *"${failOn}"*) exit 1 ;; esac\n` : '') +
      'exit 0\n',
  );
  chmodSync(path.join(bin, 'pnpm'), 0o755);
  const r = spawnSync('bash', ['scripts/prepush.sh', ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}` },
  });
  const calls = readFileSync(log, 'utf8').split('\n').filter(Boolean);
  return { status: r.status, out: `${r.stdout}${r.stderr}`, calls };
}

/** Each vitest run as its package, its flags and its files. */
const vitestRuns = (calls: string[]) =>
  calls
    .filter((c) => c.includes(' exec vitest '))
    .map((c) => {
      const [, pkg, rest] = /^--filter @crawlmouse\/(\S+) exec vitest run (.*)$/.exec(c)!;
      const words = rest!.split(' ');
      return {
        pkg: pkg!,
        flags: words.filter((w) => w.startsWith('--')),
        files: words.filter((w) => !w.startsWith('--')).sort(),
      };
    });

const PARALLEL = ['--passWithNoTests=false'];
const SWEEP_RUNS = [
  { pkg: 'scripts', flags: PARALLEL, files: SCRIPTS_SWEEPS },
  { pkg: 'web', flags: PARALLEL, files: WEB_SWEEPS },
];
const withWeb = (...related: string[]) => [
  SWEEP_RUNS[0],
  { ...SWEEP_RUNS[1], files: [...WEB_SWEEPS, ...related].sort() },
];

describe('prepush:fast', { timeout: TIMEOUT }, () => {
  it('is wired to scripts/prepush.sh, and pnpm prepush still runs the full mode', () => {
    const { scripts } = JSON.parse(readFileSync(path.join(here, '../package.json'), 'utf8'));
    expect(scripts['prepush:fast']).toBe('bash scripts/prepush.sh --fast');
    expect(scripts.prepush).toBe('bash scripts/prepush.sh');
  });

  it('runs the sweep tests, and only those, when nothing changed', () => {
    const r = runGate(repo());
    expect(r.status, r.out).toBe(0);
    expect(vitestRuns(r.calls)).toEqual(SWEEP_RUNS);
    expect(r.out).toContain('=== PREPUSH GATE PASSED ===\ncommand: pnpm prepush:fast\n');
    expect(r.out).toContain(
      'unit tests [scripts: 0 related, 2 sweep; web: 0 related, 6 sweep]: PASS',
    );
    expect(r.out).toContain('schema tests [not run (no migration or rollback changed)]: PASS');
  });

  it('runs the same earlier steps, in the same order, in both modes', () => {
    const root = repo();
    write(root, 'docs/notes.md', 'changed\n');
    const fast = runGate(root);
    const full = runGate(root, []);
    expect(fast.status, fast.out).toBe(0);
    expect(full.status, full.out).toBe(0);
    const early = [
      'exec prettier --check --ignore-unknown --no-error-on-unmatched-pattern -- docs/notes.md',
      'lint',
      'typecheck',
    ];
    expect(full.calls).toEqual(early);
    expect(fast.calls.slice(0, 3)).toEqual(early);
    for (const { out } of [fast, full]) {
      expect(out).toMatch(/lint[\s\S]*typecheck[\s\S]*specs-ran[\s\S]*pictures-ran 3/);
    }
    expect(full.out).toContain('command: pnpm prepush\n');
  });

  it('runs the tests that import a changed shared file, in its package and in a dependent one', () => {
    const root = repo();
    write(root, 'packages/engine/src/shared.ts', 'export const shared = 2;\n');
    git(root, 'commit', '-q', '-am', 'shared');
    const r = runGate(root);
    expect(r.status, r.out).toBe(0);
    expect(vitestRuns(r.calls)).toEqual([
      { pkg: 'engine', flags: PARALLEL, files: ['src/shared.test.ts'] },
      ...withWeb('lib/uses-shared.test.ts'),
    ]);
  });

  it('counts staged, unstaged and untracked changes, and runs a changed test file itself', () => {
    const root = repo();
    write(root, 'packages/engine/src/shared.ts', 'export const shared = 2;\n');
    git(root, 'add', '-A');
    write(root, 'packages/engine/src/other.test.ts', 'export const changed = 1;\n');
    write(root, 'apps/web/app/[id]/new.test.ts', 'export {};\n');
    const r = runGate(root);
    expect(r.status, r.out).toBe(0);
    expect(vitestRuns(r.calls)).toEqual([
      { pkg: 'engine', flags: PARALLEL, files: ['src/other.test.ts', 'src/shared.test.ts'] },
      ...withWeb('app/[id]/new.test.ts', 'lib/uses-shared.test.ts'),
    ]);
  });

  it('runs a test that still names a deleted file, and not a deleted test', () => {
    const root = repo();
    rmSync(path.join(root, 'apps/web/lib/gone.ts'));
    rmSync(path.join(root, 'apps/web/lib/plain.test.ts'));
    git(root, 'commit', '-q', '-am', 'delete');
    const r = runGate(root);
    expect(r.status, r.out).toBe(0);
    expect(vitestRuns(r.calls)).toEqual(withWeb('lib/gone-user.test.ts'));
  });

  it('follows a rename from its old path and to its new one', () => {
    const root = repo();
    renameSync(path.join(root, 'apps/web/lib/gone.ts'), path.join(root, 'apps/web/lib/moved.ts'));
    write(root, 'apps/web/lib/moved.test.ts', "import { gone } from './moved';\ngone;\n");
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', 'rename');
    const r = runGate(root);
    expect(r.status, r.out).toBe(0);
    expect(vitestRuns(r.calls)).toEqual(withWeb('lib/gone-user.test.ts', 'lib/moved.test.ts'));
  });

  it('does not run a whole suite when only a package.json or a Vitest config changed', () => {
    const root = repo();
    write(root, 'apps/web/package.json', '{ "type": "module", "private": true }\n');
    write(root, 'packages/engine/vitest.config.ts', 'export default {};\n');
    const r = runGate(root);
    expect(r.status, r.out).toBe(0);
    expect(vitestRuns(r.calls)).toEqual(SWEEP_RUNS);
    expect(r.out).toContain('apps/web/package.json, packages/engine/vitest.config.ts');
  });

  it('keeps the timer tests out of the parallel run', () => {
    const root = repo();
    write(root, 'packages/engine/src/clock.ts', 'export const clock = 2;\n');
    write(root, 'packages/engine/src/shared.ts', 'export const shared = 2;\n');
    const r = runGate(root);
    expect(r.status, r.out).toBe(0);
    expect(vitestRuns(r.calls).filter((v) => v.pkg === 'engine')).toEqual([
      { pkg: 'engine', flags: PARALLEL, files: ['src/shared.test.ts'] },
      { pkg: 'engine', flags: ['--no-file-parallelism', ...PARALLEL], files: [TIMER] },
    ]);
  });

  it.each([
    ['changed', (root: string) => write(root, 'infra/supabase/migrations/2_b.sql', 'select 1;\n')],
    [
      'deleted',
      (root: string) => rmSync(path.join(root, 'infra/supabase/rollbacks/1_init.revert.sql')),
    ],
  ])('runs web and scripts schema tests once when a schema file is %s', (_, change) => {
    const root = repo();
    change(root);
    // Also related to a change: it still runs once, with the schema tests.
    write(root, 'apps/web/__tests__/tables.test.ts', "export const d = 'supabase/migrations';\n");
    const r = runGate(root);
    expect(r.status, r.out).toBe(0);
    const flags = ['--maxWorkers=2', '--minWorkers=1', ...PARALLEL];
    expect(vitestRuns(r.calls)).toEqual([
      SWEEP_RUNS[0],
      { pkg: 'scripts', flags, files: ['db/rollback.test.ts'] },
      SWEEP_RUNS[1],
      { pkg: 'web', flags, files: ['__tests__/tables.test.ts'] },
    ]);
    expect(r.out).toContain('schema tests [scripts 1 test file(s), web 1 test file(s)]: PASS');
  });

  it('runs the email-template tests when a template changed or was deleted', () => {
    const root = repo();
    expect(runGate(root).calls).not.toContain('test:templates');
    rmSync(path.join(root, 'infra/supabase/email-templates/signup.html'));
    const r = runGate(root);
    expect(r.status, r.out).toBe(0);
    expect(r.calls).toContain('test:templates');
  });

  it.each([
    ['related', 'src/shared.test.ts'],
    ['sweep', 'golive/env-scan.test.ts'],
    ['schema', 'db/rollback.test.ts'],
    ['timer', TIMER],
    ['email-template', 'test:templates'],
  ])('fails when a %s test fails', (_, failOn) => {
    const root = repo();
    write(root, 'packages/engine/src/shared.ts', 'export const shared = 2;\n');
    write(root, 'packages/engine/src/clock.ts', 'export const clock = 2;\n');
    write(root, 'infra/supabase/migrations/2_b.sql', 'select 1;\n');
    write(root, 'infra/supabase/email-templates/signup.html', '<p>new</p>\n');
    const r = runGate(root, ['--fast'], failOn);
    expect(r.calls.at(-1)).toContain(failOn);
    expect(r.status).not.toBe(0);
    expect(r.out).not.toContain('PREPUSH GATE PASSED');
  });

  it.each([
    'apps/web/__tests__/security/route-policy.test.ts',
    'apps/web/lib/v2/view/rail-developer-sweep.test.ts',
    'apps/web/__tests__/identify-person-mount.test.ts',
    'scripts/golive/env-scan.test.ts',
  ])('fails when the required sweep test %s is missing', (file) => {
    const root = repo();
    rmSync(path.join(root, file));
    const r = runGate(root);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain(`required sweep test missing: ${file}`);
    expect(r.out).not.toContain('PREPUSH GATE PASSED');
  });

  it('rejects an unknown argument before running anything', () => {
    const root = repo();
    for (const args of [['--quick'], ['--fast', 'extra']]) {
      const r = runGate(root, args);
      expect(r.status).toBe(2);
      expect(r.out).toContain('unknown argument');
      expect(r.calls).toEqual([]);
    }
  });
});

describe('prepush (full)', { timeout: TIMEOUT }, () => {
  it('runs the whole suite of each changed package, and no sweep', () => {
    const root = repo();
    write(root, 'packages/engine/src/shared.ts', 'export const shared = 2;\n');
    write(root, 'apps/web/lib/plain.test.ts', 'export const a = 1;\n');
    const r = runGate(root, []);
    expect(r.status, r.out).toBe(0);
    expect(r.calls.slice(3)).toEqual([
      '--filter @crawlmouse/web test',
      '--filter @crawlmouse/engine test',
    ]);
    expect(r.out).toContain('unit tests [@crawlmouse/web @crawlmouse/engine]: PASS');
  });
});

describe('fast-tests on this repository', () => {
  it('has each file the engine timer script names', () => {
    const engine = path.join(here, '../packages/engine');
    const { scripts } = JSON.parse(readFileSync(path.join(engine, 'package.json'), 'utf8'));
    const files = (scripts['test:timers'] as string)
      .split(' ')
      .filter((w) => /\.test\.ts$/.test(w));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(existsSync(path.join(engine, f)), f).toBe(true);
  });
});
