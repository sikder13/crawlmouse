#!/usr/bin/env node
// Lists the test files `pnpm prepush:fast` runs, for scripts/prepush.sh.
//
//   node scripts/fast-tests.mjs <base commit> <1 when migrations or rollbacks changed, else 0>
//
// Prints "<package>\t<group>\t<test file relative to the package>\t<reason>" per line, each test
// file once. Groups: "schema" (the list from schema-tests.mjs, when the second argument is 1),
// "serial" (the engine's timer tests, which must not run beside other files) and "parallel".
// Reasons: "schema", "sweep" (runs on every push) and "related" (Vitest finds that the test is, or
// imports, a changed file). Exits nonzero when a required sweep test is missing.
//
// It only lists. Vitest's related-file selection comes from its Node API, because `vitest list` does
// not take the option and `vitest related` cannot leave the timer tests to a run of their own.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packages = {
  '@crawlmouse/web': 'apps/web',
  '@crawlmouse/engine': 'packages/engine',
  '@crawlmouse/types': 'packages/types',
  '@crawlmouse/worker': 'packages/worker',
  '@crawlmouse/timing': 'packages/timing',
  '@crawlmouse/inngest': 'inngest',
  '@crawlmouse/scripts': 'scripts',
};
const WEB = '@crawlmouse/web';
const ENGINE = '@crawlmouse/engine';
const SCRIPTS = '@crawlmouse/scripts';

const SECURITY_DIR = 'apps/web/__tests__/security';
const REQUIRED_SWEEPS = [
  `${SECURITY_DIR}/ci-workflow.test.ts`,
  `${SECURITY_DIR}/access-matrix.test.ts`,
  `${SECURITY_DIR}/route-policy.test.ts`,
  'apps/web/lib/v2/view/rail-developer-sweep.test.ts',
  'apps/web/__tests__/identify-person-mount.test.ts',
  'scripts/golive/env-scan.test.ts',
];

const isTest = (f) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(f);
const isCode = (f) => /\.[cm]?[jt]sx?$/.test(f);
// Vitest answers a change to one of these with every test in the package, so they are not passed on.
const isRerunTrigger = (f) => /(^|\/)(package\.json|(vitest|vite)\.config\.[^/]+)$/.test(f);

function fail(message) {
  console.error(`fast-tests: ${message}`);
  process.exit(1);
}

const gitList = (...args) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 })
    .split('\0')
    .filter(Boolean);

function walk(dir) {
  return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
    if (e.name === 'node_modules') return [];
    const f = `${dir}/${e.name}`;
    return e.isDirectory() ? walk(f) : [f];
  });
}

function sweepTests() {
  const missing = REQUIRED_SWEEPS.filter((f) => !existsSync(path.join(root, f)));
  if (missing.length > 0) fail(`required sweep test missing: ${missing.join(', ')}`);
  // env-scan.test.ts is the env-classes test; a scripts test that imports the module joins it.
  const envClasses = walk('scripts').filter(
    (f) =>
      isTest(f) &&
      // An import statement, not the same words inside a string.
      /^(import\b.*|\}) from ['"][./\w-]*\/env-classes['"]/m.test(
        readFileSync(path.join(root, f), 'utf8'),
      ),
  );
  return [...new Set([...REQUIRED_SWEEPS, ...walk(SECURITY_DIR).filter(isTest), ...envClasses])];
}

/** The engine tests its own `test:timers` script runs one file at a time. */
function serialTests() {
  const dir = packages[ENGINE];
  const { scripts } = JSON.parse(readFileSync(path.join(root, dir, 'package.json'), 'utf8'));
  const files = (scripts?.['test:timers'] ?? '').split(/\s+/).filter(isTest);
  if (files.length === 0) fail(`no test files in the test:timers script of ${dir}/package.json`);
  return new Set(files.map((f) => `${dir}/${f}`));
}

/** Files that still name a deleted file by a relative or `@/` path: an import, a mock or a read. */
function filesNaming(deleted) {
  const bare = (f) => f.replace(/\.[cm]?[jt]sx?$/, '');
  const gone = new Set(deleted.flatMap((f) => [f, bare(f), bare(f).replace(/\/index$/, '')]));
  return gitList('ls-files', '-z', '--cached', '--others', '--exclude-standard').filter((f) => {
    if (!isCode(f) || !existsSync(path.join(root, f))) return false;
    for (const [, spec] of readFileSync(path.join(root, f), 'utf8').matchAll(
      /['"`]((?:\.{1,2}|@)\/[^'"`\s]+)['"`]/g,
    )) {
      const target = spec.startsWith('@/')
        ? path.posix.join('apps/web', spec.slice(2))
        : path.posix.join(path.posix.dirname(f), spec);
      if (gone.has(target) || gone.has(bare(target))) return true;
    }
    return false;
  });
}

/** Changed since base, committed or not. A rename is its old path (deleted) and its new path. */
function relatedInputs(base) {
  const changed = [
    ...new Set([
      ...gitList('diff', '-z', '--name-only', '--no-renames', base),
      ...gitList('ls-files', '-z', '--others', '--exclude-standard'),
    ]),
  ];
  const exists = (f) => existsSync(path.join(root, f)) && statSync(path.join(root, f)).isFile();
  const deleted = changed.filter((f) => !exists(f) && isCode(f));
  const inputs = [...changed.filter(exists), ...(deleted.length > 0 ? filesNaming(deleted) : [])];
  const triggers = inputs.filter(isRerunTrigger);
  if (triggers.length > 0) {
    console.error(
      `fast-tests: not used to select tests (CI runs the whole suites): ${triggers.join(', ')}`,
    );
  }
  return [...new Set(inputs)].filter((f) => !isRerunTrigger(f));
}

async function relatedTests(inputs) {
  // Vitest reads an absent list as "every test", so an empty one never reaches it.
  if (inputs.length === 0) return [];
  const { createVitest } = await import('vitest/node');
  const related = inputs.map((f) => path.join(root, f));
  const found = [];
  // Every package is asked, not only the changed one: tests import across packages, by package name
  // and by relative path.
  for (const dir of Object.values(packages)) {
    if (!existsSync(path.join(root, dir))) continue;
    const vitest = await createVitest(
      'test',
      { root: path.join(root, dir), watch: false, run: true, related },
      { logLevel: 'error' },
    );
    try {
      for (const spec of await vitest.listFiles([])) {
        found.push(path.relative(root, spec.moduleId).split(path.sep).join('/'));
      }
    } finally {
      await vitest.close();
    }
  }
  return found;
}

function schemaTests() {
  const names = { web: WEB, scripts: SCRIPTS };
  return execFileSync('node', [path.join(root, 'scripts/schema-tests.mjs')], { encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [name, file] = line.split('\t');
      return `${packages[names[name]]}/${file}`;
    });
}

const [base, schemaChanged] = process.argv.slice(2);
if (!base || !['0', '1'].includes(schemaChanged)) fail('usage: fast-tests.mjs <base> <0|1>');

const serial = serialTests();
const plan = new Map();
const add = (files, reason) => {
  for (const f of files) {
    if (plan.has(f)) continue;
    const pkg = Object.keys(packages).find((p) => f.startsWith(`${packages[p]}/`));
    const group = reason === 'schema' ? 'schema' : serial.has(f) ? 'serial' : 'parallel';
    plan.set(f, [pkg, group, path.posix.relative(packages[pkg], f), reason].join('\t'));
  }
};
if (schemaChanged === '1') add(schemaTests(), 'schema');
add(sweepTests(), 'sweep');
add(await relatedTests(relatedInputs(base)), 'related');
process.stdout.write([...plan.values()].sort().join('\n') + '\n');
