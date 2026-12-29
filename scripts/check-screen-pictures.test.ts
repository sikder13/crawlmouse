import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// screen-pictures (scripts/check-screen-pictures.mjs): a push that changes a screen file must carry
// regenerated reference pictures, unless a CI run proves the visual set passed with 0 diffs.

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, 'check-screen-pictures.mjs');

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

/** A repository with main at a first commit, and a branch checked out from it. */
function repo() {
  const root = mkdtempSync(path.join(tmpdir(), 'screen-pictures-'));
  dirs.push(root);
  git(root, 'init', '-q', '-b', 'main');
  write(root, 'apps/web/components/card.tsx', 'export const a = 1;\n');
  write(root, 'tests/visual/__snapshots__/card-1280-light.png', 'png-1');
  write(root, 'docs/notes.md', 'notes\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(root, 'checkout', '-q', '-b', 'work');
  return root;
}

function run(root: string, env: Record<string, string> = {}) {
  const r = spawnSync('node', [script], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, PREPUSH_NO_PICTURE_CHANGE: '', ...env },
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

/** A fake `gh` that answers the run and jobs calls from files. */
function fakeGh(run: object, jobs: object[], list: number[] = []) {
  const dir = mkdtempSync(path.join(tmpdir(), 'screen-pictures-gh-'));
  dirs.push(dir);
  writeFileSync(path.join(dir, 'run.json'), JSON.stringify(run));
  writeFileSync(path.join(dir, 'jobs.json'), JSON.stringify(jobs));
  writeFileSync(path.join(dir, 'list.json'), JSON.stringify(list));
  const bin = path.join(dir, 'gh');
  writeFileSync(
    bin,
    `#!/usr/bin/env bash
for a in "$@"; do
  case "$a" in
    */jobs*) cat "${dir}/jobs.json"; exit 0 ;;
    *head_sha=*) cat "${dir}/list.json"; exit 0 ;;
    */actions/runs/*) cat "${dir}/run.json"; exit 0 ;;
  esac
done
exit 1
`,
  );
  chmodSync(bin, 0o755);
  return `${dir}:${process.env.PATH ?? ''}`;
}

const passedJobs = [
  { name: 'visual', conclusion: 'success' },
  { name: 'visual-shard (1, 1/9)', conclusion: 'success' },
  { name: 'visual-once (a)', conclusion: 'success' },
  { name: 'visual-production-checks', conclusion: 'success' },
];
const ciRun = (head: string, over: object = {}) => ({
  path: '.github/workflows/ci.yml',
  status: 'completed',
  head_sha: head,
  ...over,
});

describe('screen-pictures', () => {
  it('passes when no screen file changed', () => {
    const root = repo();
    write(root, 'docs/notes.md', 'changed\n');
    git(root, 'commit', '-qam', 'docs');
    const r = run(root);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('no screen file changed');
  });

  it('refuses a committed screen change without a changed reference picture', () => {
    const root = repo();
    write(root, 'apps/web/components/card.tsx', 'export const a = 2;\n');
    git(root, 'commit', '-qam', 'screen');
    const r = run(root);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain('screen-pictures: FAIL');
    expect(r.out).toContain('apps/web/components/card.tsx');
  });

  it('refuses an uncommitted or untracked screen change without pictures', () => {
    const root = repo();
    write(root, 'apps/web/app/new/page.tsx', 'export default function P() { return null; }\n');
    const r = run(root);
    expect(r.status, r.out).toBe(1);
  });

  it('passes when a reference picture changed in the same push', () => {
    const root = repo();
    write(root, 'apps/web/components/card.tsx', 'export const a = 2;\n');
    write(root, 'tests/visual/__snapshots__/card-1280-light.png', 'png-2');
    git(root, 'commit', '-qam', 'screen and picture');
    const r = run(root);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('reference pictures changed in the same push');
  });

  it('counts a deleted screen file and does not count a deleted picture as unchanged', () => {
    const root = repo();
    git(root, 'rm', '-q', 'apps/web/components/card.tsx');
    git(root, 'commit', '-qm', 'delete screen');
    expect(run(root).status).toBe(1);
    git(root, 'rm', '-q', 'tests/visual/__snapshots__/card-1280-light.png');
    git(root, 'commit', '-qm', 'delete picture');
    expect(run(root).status).toBe(0);
  });

  it('accepts the no-picture-change marker when the named run proved visual passed', () => {
    const root = repo();
    write(root, 'apps/web/components/card.tsx', 'export const a = 2;\n');
    git(root, 'commit', '-qam', 'screen, no picture change');
    const head = git(root, 'rev-parse', 'HEAD');
    const PATH = fakeGh(ciRun(head), passedJobs);
    const r = run(root, { PATH, PREPUSH_NO_PICTURE_CHANGE: '123' });
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('proved visual passed with 0 diffs');
  });

  it('rejects the marker when visual failed, was deferred, or a picture job was skipped', () => {
    const root = repo();
    write(root, 'apps/web/components/card.tsx', 'export const a = 2;\n');
    git(root, 'commit', '-qam', 'screen');
    const head = git(root, 'rev-parse', 'HEAD');

    let PATH = fakeGh(ciRun(head), [
      { name: 'visual', conclusion: 'failure' },
      ...passedJobs.slice(1),
    ]);
    let r = run(root, { PATH, PREPUSH_NO_PICTURE_CHANGE: '123' });
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain('visual is failure');

    PATH = fakeGh(ciRun(head), [
      {
        name: 'visual (deferred: not up for merge, or another run reports it)',
        conclusion: 'success',
      },
      { name: 'visual-shard', conclusion: 'skipped' },
    ]);
    r = run(root, { PATH, PREPUSH_NO_PICTURE_CHANGE: '123' });
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain('did not run the visual set');

    PATH = fakeGh(ciRun(head), [
      { name: 'visual', conclusion: 'success' },
      { name: 'visual-shard (1, 1/9)', conclusion: 'skipped' },
      ...passedJobs.slice(2),
    ]);
    r = run(root, { PATH, PREPUSH_NO_PICTURE_CHANGE: '123' });
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain('visual-shard (1, 1/9) is skipped');
  });

  it('rejects the marker when the proven run does not cover this tree', () => {
    const root = repo();
    write(root, 'apps/web/components/card.tsx', 'export const a = 2;\n');
    git(root, 'commit', '-qam', 'screen');
    const proven = git(root, 'rev-parse', 'HEAD');
    write(root, 'apps/web/components/card.tsx', 'export const a = 3;\n');
    const PATH = fakeGh(ciRun(proven), passedJobs);
    const r = run(root, { PATH, PREPUSH_NO_PICTURE_CHANGE: '123' });
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain('does not cover this tree');
  });

  it('rejects a marker that is not a run id', () => {
    const root = repo();
    write(root, 'apps/web/components/card.tsx', 'export const a = 2;\n');
    const r = run(root, { PREPUSH_NO_PICTURE_CHANGE: 'yes' });
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain('not a CI run id');
  });

  it('lets a workflow, package.json, scripts, docs or test change through without pictures', () => {
    const root = repo();
    write(root, '.github/workflows/ci.yml', 'name: CI\n');
    write(root, 'package.json', '{}\n');
    write(root, 'scripts/tool.sh', 'echo hi\n');
    write(root, 'docs/notes.md', 'changed\n');
    write(root, 'apps/web/components/card.test.tsx', 'test\n');
    write(root, 'apps/web/app/api/health/route.ts', 'export const GET = 1;\n');
    const r = run(root);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('no screen file changed');
  });

  it.each([
    'apps/web/app/dashboard/page.tsx',
    'apps/web/app/layout.tsx',
    'apps/web/lib/v2/view/rows.ts',
    'apps/web/lib/v2/copy/today.ts',
    'apps/web/app/globals.css',
  ])('refuses a change to %s without a changed reference picture', (file) => {
    const root = repo();
    write(root, file, 'changed\n');
    const r = run(root);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain(file);
  });

  it('passes a screen change with no picture change when the last visual run on the head is green', () => {
    const root = repo();
    write(root, 'apps/web/components/card.tsx', 'export const a = 2;\n');
    git(root, 'commit', '-qam', 'screen, no picture change');
    const head = git(root, 'rev-parse', 'HEAD');
    let PATH = fakeGh(ciRun(head), passedJobs, [456]);
    let r = run(root, { PATH });
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('last visual run on this head: CI run 456 proved visual passed');

    PATH = fakeGh(
      ciRun(head),
      [{ name: 'visual', conclusion: 'failure' }, ...passedJobs.slice(1)],
      [456],
    );
    r = run(root, { PATH });
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain('visual is failure');
  });
});
