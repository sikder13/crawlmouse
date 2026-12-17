import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  REPO,
  block,
  parseNotRequiredJobs,
  parseRequiredChecks,
  readCiTimingDoc,
} from './helpers/required-checks';

// S-06: docs/ops/ci-timing.md names the checks `main` requires, and they stay required-check
// compatible: each is reported by one job of ci.yml under a stable name. A rollback rehearsal
// checklist for the app and the worker sits in docs/ops/ with a place to record each run.

type Job = { name?: string; strategy?: { matrix?: Record<string, unknown> } };

const ci = parse(readFileSync(join(REPO, '.github/workflows/ci.yml'), 'utf8')) as {
  jobs: Record<string, Job>;
};
const doc = readCiTimingDoc();
const required = parseRequiredChecks(doc);

/**
 * The check names a job reports: its name, or its id, once per matrix value. A conditional name
 * (`${{ cond && 'a' || 'b' }}`, the `visual` job's) is read as 'b', the one an open gate reports.
 */
function checkNames(id: string, j: Job): string[] {
  const conditional = /^\$\{\{ .+ && '[^']+' \|\| '([^']+)' \}\}$/.exec(j.name ?? '');
  const name = conditional ? conditional[1]! : (j.name ?? id);
  const matrix = j.strategy?.matrix;
  if (!matrix) return [name];
  return Object.entries(matrix).reduce<string[]>(
    (names, [key, values]) =>
      Array.isArray(values)
        ? names.flatMap((n) => values.map((v) => n.replaceAll(`\${{ matrix.${key} }}`, String(v))))
        : names,
    [name],
  );
}

const reporters = (check: string) =>
  Object.entries(ci.jobs)
    .filter(([id, j]) => checkNames(id, j).includes(check))
    .map(([id]) => id);

describe('the required checks in docs/ops/ci-timing.md', () => {
  it('are the checks the protect-main ruleset requires', () => {
    expect(required.map((r) => r.check).sort()).toEqual(
      [
        'build',
        'gitleaks',
        'lint',
        'migrations-append-only',
        'osv-scanner',
        'test (engine)',
        'test (inngest)',
        'test (timing)',
        'test (web)',
        'typecheck',
        'visual',
      ].sort(),
    );
  });

  it('name lint, typecheck, build and the tests', () => {
    const names = required.map((r) => r.check);
    expect(names).toEqual(expect.arrayContaining(['lint', 'typecheck', 'build', 'test (web)']));
    expect(names.filter((n) => n.startsWith('test ('))).not.toHaveLength(0);
  });

  it('list each check once', () => {
    const names = required.map((r) => r.check);
    expect(new Set(names).size).toBe(names.length);
  });

  it.each(required.map((r) => [r.check, r.job]))(
    '%s is reported by exactly one job of ci.yml, the job %s',
    (check, job) => {
      expect(reporters(check)).toEqual([job]);
    },
  );

  it('cover every job of ci.yml, as required or in the list of jobs that are not', () => {
    const listed = new Set([...required.map((r) => r.job), ...parseNotRequiredJobs(doc)]);
    const missing = Object.keys(ci.jobs).filter((id) => !listed.has(id));
    expect(missing).toEqual([]);
  });

  it('list no job as not required that ci.yml does not have', () => {
    const jobs = new Set(Object.keys(ci.jobs));
    const bullets = block(doc, 'not-required-jobs')
      .split('\n')
      .filter((l) => l.startsWith('- '))
      .map((l) => /^- `([^`]+)`/.exec(l)?.[1]);
    for (const id of bullets) expect(jobs.has(id ?? '')).toBe(true);
  });

  it('a renamed required job fails the check (the parser reads the table)', () => {
    const renamed = doc.replace('| `lint`', '| `lint (renamed)`');
    const rows = parseRequiredChecks(renamed);
    const row = rows.find((r) => r.check === 'lint (renamed)');
    expect(row).toBeDefined();
    expect(reporters(row!.check)).toEqual([]);
  });

  it('throws when the table markers are missing', () => {
    expect(() => parseRequiredChecks('no table here')).toThrow(/required-checks:start/);
  });
});

describe('the rollback rehearsal checklist', () => {
  const file = join(REPO, 'docs/ops/rollback-rehearsal.md');
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';

  it('is in docs/ops', () => {
    expect(existsSync(file)).toBe(true);
  });

  it('rehearses the Vercel production rollback and the Inngest resync', () => {
    expect(text).toMatch(/## The app: Vercel Instant Rollback/);
    expect(text).toContain('vercel rollback ');
    expect(text).toContain('curl -fsS -X PUT https://crawlmouse.com/api/webhooks/inngest');
    expect(text).toMatch(/Undo the rollback/);
  });

  it('rehearses the worker release rollback on the staging app, with the toml it shipped with', () => {
    expect(text).toMatch(/## The worker: the previous Fly release, on staging/);
    expect(text).toContain('flyctl releases --app crawlmouse-worker-staging --image');
    expect(text).toMatch(
      /flyctl deploy --app crawlmouse-worker-staging --config \S+ --image <W1's image>/,
    );
    expect(text).toContain('packages/worker/fly.toml');
  });

  it('has a record table for each rehearsal’s result', () => {
    const record = text.slice(text.indexOf('## Record'));
    expect(record).toMatch(/\| date \| who \| part \| from → to \| time \| result \| notes \|/);
  });

  it('points at the procedures it rehearses, and they exist', () => {
    for (const path of [
      'docs/ops/go-live.md',
      'docs/ops/incident-plan.md',
      'docs/ops/worker-runbook.md',
    ]) {
      expect(text).toContain(path);
      expect(existsSync(join(REPO, path))).toBe(true);
    }
  });
});
