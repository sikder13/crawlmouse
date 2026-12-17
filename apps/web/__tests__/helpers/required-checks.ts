import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The checks `main` requires, read from docs/ops/ci-timing.md ("Required checks for `main`"). The
 * document is the one list: the tests compare it with .github/workflows/ci.yml, so a rename on
 * either side fails them.
 */
export const REPO = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../..');
export const CI_TIMING_DOC = join(REPO, 'docs/ops/ci-timing.md');

export type RequiredCheck = { check: string; job: string };

/** The text between `<!-- <name>:start -->` and `<!-- <name>:end -->`; throws when either is missing. */
export function block(source: string, name: string): string {
  const start = `<!-- ${name}:start -->`;
  const end = `<!-- ${name}:end -->`;
  const from = source.indexOf(start);
  const to = source.indexOf(end);
  if (from === -1 || to === -1 || to < from) {
    throw new Error(`docs/ops/ci-timing.md has no ${start} … ${end} block`);
  }
  return source.slice(from + start.length, to);
}

/** The rows of the required-checks table: the first two cells, each one backticked name. */
export function parseRequiredChecks(source: string): RequiredCheck[] {
  const rows: RequiredCheck[] = [];
  for (const line of block(source, 'required-checks').split('\n')) {
    const m = /^\|\s*`([^`]+)`\s*\|\s*`([^`]+)`\s*\|/.exec(line.trim());
    if (m) rows.push({ check: m[1]!, job: m[2]! });
  }
  return rows;
}

/** Every backticked token in the list of jobs whose checks are not required. */
export function parseNotRequiredJobs(source: string): string[] {
  return [...block(source, 'not-required-jobs').matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
}

export function readCiTimingDoc(): string {
  return readFileSync(CI_TIMING_DOC, 'utf8');
}

export function requiredChecks(): RequiredCheck[] {
  return parseRequiredChecks(readCiTimingDoc());
}
