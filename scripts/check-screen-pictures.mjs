#!/usr/bin/env node
// screen-pictures: refuses a push that changes a screen file without regenerated reference
// pictures in the same change.
//
// A screen file is screen source under apps/web that draws or words a screen, by this check's own
// list: apps/web/components/, the pages and layouts under apps/web/app/, apps/web/lib/v2/view/,
// apps/web/lib/v2/copy/, and style files (*.css, apps/web/styles/). Workflows, package.json,
// lockfiles, scripts, docs, tests and server-only code are not screen files, even when they are on
// the CI visual list in .github/workflows/scripts/changes.mjs: for those the push goes through and
// CI's visual run decides.
//
// Reference pictures are the committed baselines under tests/visual/__snapshots__/,
// tests/visual/reference/ and tests/visual/frames/. They count as regenerated when at least one
// of them is added, changed or deleted in the same change (merge-base with main to the working
// tree, untracked files included).
//
// A screen change that leaves every picture as it was passes only when a visual run proves 0 diffs
// for this tree: the last CI run on HEAD, or the run named by PREPUSH_NO_PICTURE_CHANGE=<run id>.
// The run must be completed, its `visual` job must have run under the plain name `visual` (not
// deferred) and passed, and every visual job that compares screenshots (visual-shard,
// visual-once, visual-production-checks) must have passed rather than been skipped. The screen
// files and reference pictures in the working tree must be the same as at the run's head commit.
//
// Usage: node scripts/check-screen-pictures.mjs [base-ref]   (default: merge-base with origin/main)

import { execFileSync, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
process.chdir(root);

export const PICTURE_DIRS = [
  'tests/visual/__snapshots__/',
  'tests/visual/reference/',
  'tests/visual/frames/',
];
const PICTURE_JOBS = ['visual-shard', 'visual-once', 'visual-production-checks'];

export function isPicture(file) {
  return PICTURE_DIRS.some((d) => file.startsWith(d));
}

const TEST_SUFFIX = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

function isTestFile(file) {
  return file.split('/').includes('__tests__') || TEST_SUFFIX.test(file);
}
const PAGE_OR_LAYOUT =
  /^apps\/web\/app\/(?:.*\/)?(?:page|layout|template|loading|error|not-found|global-error|default)\.[jt]sx?$/;

export function isScreenFile(file) {
  if (!file.startsWith('apps/web/')) return false;
  if (isTestFile(file) || isPicture(file)) return false;
  if (file.endsWith('.css') || file.startsWith('apps/web/styles/')) return true;
  if (file.startsWith('apps/web/components/')) return true;
  if (file.startsWith('apps/web/lib/v2/view/')) return true;
  if (file.startsWith('apps/web/lib/v2/copy/')) return true;
  return PAGE_OR_LAYOUT.test(file);
}

function git(args, opts = {}) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
}

function splitZ(text) {
  return text.split('\0').filter((f) => f !== '');
}

/** Files that differ between `base` and the working tree, plus untracked files. */
export function changedFiles(base) {
  const diff = splitZ(
    git(['-c', 'core.quotePath=false', 'diff', '--name-only', '--no-renames', '-z', base]),
  );
  const untracked = splitZ(
    git(['-c', 'core.quotePath=false', 'ls-files', '--others', '--exclude-standard', '-z']),
  );
  return [...new Set([...diff, ...untracked])].sort();
}

function resolveBase(arg) {
  if (arg) return git(['rev-parse', arg]).trim();
  for (const ref of ['origin/main', 'main']) {
    const r = spawnSync('git', ['merge-base', ref, 'HEAD'], { encoding: 'utf8' });
    if (r.status === 0) return r.stdout.trim();
  }
  return git(['rev-parse', 'HEAD^']).trim();
}

/** Compare screen files and pictures between a commit and the working tree. */
function screenStateDiffers(commit) {
  const files = splitZ(
    git(['-c', 'core.quotePath=false', 'diff', '--name-only', '--no-renames', '-z', commit]),
  );
  const untracked = splitZ(
    git(['-c', 'core.quotePath=false', 'ls-files', '--others', '--exclude-standard', '-z']),
  );
  return [...files, ...untracked].filter((f) => isScreenFile(f) || isPicture(f));
}

function gh(args) {
  const r = spawnSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`gh ${args.join(' ')} failed: ${(r.stderr || '').trim()}`);
  return r.stdout;
}

function repository() {
  if (process.env.SCREEN_PICTURES_REPO) return process.env.SCREEN_PICTURES_REPO;
  return 'sikder13/crawlmouse';
}

/** Returns null when the run proves 0 diffs for this tree, else the reason it does not. */
export function markerProof(runId) {
  if (!/^[0-9]+$/.test(runId)) return `the marker '${runId}' is not a CI run id`;
  const repo = repository();
  let run;
  try {
    run = JSON.parse(gh(['api', `repos/${repo}/actions/runs/${runId}`]));
  } catch (e) {
    return `could not read run ${runId}: ${e.message}`;
  }
  if (run.path !== '.github/workflows/ci.yml') return `run ${runId} is not a CI run (${run.path})`;
  if (run.status !== 'completed') return `run ${runId} has not finished (${run.status})`;
  const jobs = JSON.parse(
    gh([
      'api',
      '--paginate',
      `repos/${repo}/actions/runs/${runId}/jobs?per_page=100`,
      '--jq',
      '[.jobs[]|{name,conclusion}]',
    ]),
  );
  const visual = jobs.filter((j) => j.name === 'visual' || j.name.startsWith('visual ('));
  if (visual.length !== 1) return `run ${runId} has no single visual check`;
  if (visual[0].name !== 'visual')
    return `run ${runId} did not run the visual set (${visual[0].name})`;
  if (visual[0].conclusion !== 'success') return `run ${runId}: visual is ${visual[0].conclusion}`;
  for (const prefix of PICTURE_JOBS) {
    const matched = jobs.filter(
      (j) =>
        j.name === prefix || j.name.startsWith(`${prefix} `) || j.name.startsWith(`${prefix} (`),
    );
    if (matched.length === 0) return `run ${runId} has no ${prefix} job`;
    const notPassed = matched.filter((j) => j.conclusion !== 'success');
    if (notPassed.length > 0) {
      return `run ${runId}: ${notPassed.map((j) => `${j.name} is ${j.conclusion}`).join(', ')}`;
    }
  }
  const head = run.head_sha;
  if (spawnSync('git', ['cat-file', '-e', `${head}^{commit}`]).status !== 0) {
    spawnSync('git', ['fetch', '--quiet', 'origin', head], { encoding: 'utf8' });
  }
  if (spawnSync('git', ['cat-file', '-e', `${head}^{commit}`]).status !== 0) {
    return `run ${runId}: its head commit ${head} is not available locally`;
  }
  const differs = screenStateDiffers(head);
  if (differs.length > 0) {
    return `run ${runId} (${head.slice(0, 8)}) does not cover this tree; screen files or pictures differ:\n  ${differs.join('\n  ')}`;
  }
  return null;
}

/** The newest completed CI run on HEAD, or null. */
function lastRunOnHead() {
  const head = git(['rev-parse', 'HEAD']).trim();
  try {
    const runs = JSON.parse(
      gh([
        'api',
        `repos/${repository()}/actions/workflows/ci.yml/runs?head_sha=${head}&per_page=20`,
        '--jq',
        '[.workflow_runs[]|select(.status=="completed")|.id]',
      ]),
    );
    return runs.length > 0 ? String(runs[0]) : null;
  } catch {
    return null;
  }
}

function main() {
  const base = resolveBase(process.argv[2]);
  const files = changedFiles(base);
  const screens = files.filter(isScreenFile);
  const pictures = files.filter(isPicture);
  console.log(
    `screen-pictures: ${screens.length} screen file(s) and ${pictures.length} reference picture(s) changed since ${base.slice(0, 8)}`,
  );
  if (screens.length === 0) {
    console.log('screen-pictures: PASS (no screen file changed)');
    return 0;
  }
  for (const f of screens) console.log(`  screen: ${f}`);
  if (pictures.length > 0) {
    for (const f of pictures) console.log(`  picture: ${f}`);
    console.log('screen-pictures: PASS (reference pictures changed in the same push)');
    return 0;
  }
  let marker = (process.env.PREPUSH_NO_PICTURE_CHANGE ?? '').trim();
  let source = 'no-picture-change marker';
  if (marker === '') {
    const last = lastRunOnHead();
    if (last !== null) {
      marker = last;
      source = 'last visual run on this head';
    }
  }
  if (marker !== '') {
    const why = markerProof(marker);
    if (why === null) {
      console.log(
        `screen-pictures: PASS (${source}: CI run ${marker} proved visual passed with 0 diffs)`,
      );
      return 0;
    }
    console.error(
      `screen-pictures: FAIL: ${source} (CI run ${marker}) does not prove 0 diffs: ${why}`,
    );
    return 1;
  }
  console.error(
    'screen-pictures: FAIL: a screen file changed but no reference picture changed in the same push.\n' +
      'Regenerate the reference pictures in the CI container and commit them with this change.\n' +
      'If the change leaves every picture as it was, it passes once the last visual run on this head is green, or with PREPUSH_NO_PICTURE_CHANGE=<run id> naming a CI run of this exact tree whose visual check ran and passed.',
  );
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exit(main());
}
