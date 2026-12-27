/**
 * Test support for the place in line (issue #588): the bad-site fixture's account with a queued
 * check on each of its two sites, a re-check of the one with a result and the first check of the other.
 */
import type { Check } from '@crawlmouse/types/v2';
import { fixture } from '../fixtures';
import type { AccountDataset } from './account';

const bad = fixture('bad-site');

export const LINE_ACCOUNT = 'a0000000-0000-4000-8000-000000000001';
const site = (id: string) => ({ id, host: bad.sites.find((s) => s.id === id)!.host });
/** The site with a saved result, whose queued check is a re-check. */
export const AGAIN = {
  ...site('50000000-0000-4000-8000-000000000001'),
  checkId: 'c0000000-0000-4000-8000-0000000000a1',
};
/** The site with no result, whose queued check is its first. */
export const FIRST = {
  ...site('50000000-0000-4000-8000-000000000002'),
  checkId: 'c0000000-0000-4000-8000-0000000000a2',
};
export const LINE_NOW = bad.as_of;

/** The queued row of a site, asked for a minute before `LINE_NOW`. */
function queued(of: typeof AGAIN): Check {
  const model = bad.checks.find((c) => c.site_id === of.id)!;
  return {
    ...model,
    id: of.checkId,
    previous_check_id: null,
    status: 'queued',
    trigger: 'manual',
    queued_at: new Date(Date.parse(LINE_NOW) - 60_000).toISOString(),
    started_at: null,
    finished_at: null,
    tested_at: null,
    deferred_until: null,
    failure_reason: null,
    result_email: null,
    coverage: null,
    technical_seo: null,
    ai_readability: null,
    structure: null,
    without_js: null,
    content: null,
    signals: [],
    crawlers: [],
    stack: null,
    competitors: [],
    progress: null,
  };
}

/** The account with those two checks queued, and nothing else under way. */
export function lineDataset(): AccountDataset {
  const ended = (c: Check) => !['queued', 'running', 'deferred'].includes(c.status);
  return {
    ...bad,
    checks: [
      ...bad.checks.filter((c) => c.site_id !== FIRST.id && ended(c)),
      queued(AGAIN),
      queued(FIRST),
    ],
    fixes: bad.fixes.filter((f) => f.site_id !== FIRST.id),
  };
}

/** `readPlaces`'s answer for the two checks; a site left out is in no line. */
export const placesOf = (again?: number, first?: number): ReadonlyMap<string, number> =>
  new Map([
    ...(again === undefined ? [] : [[AGAIN.checkId, again] as const]),
    ...(first === undefined ? [] : [[FIRST.checkId, first] as const]),
  ]);
