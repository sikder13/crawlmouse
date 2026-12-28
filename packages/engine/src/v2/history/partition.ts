/**
 * `partitionOriginals` (issue #627): what one check says about the pages a fix was first found on.
 *
 * Every original gets one status, and the four lists hold those that did not pass. A pass is not
 * listed: passed = the originals less the four lists. So a page outside the originals can neither add
 * a repair nor fill in for an original that was not measured; one that fails is counted in
 * `new_failures` and named nowhere.
 *
 * Under another rule version than the originals', nothing is comparable: the state is `incomparable`
 * and every original is unknown.
 */
import { addressList } from './addresses.js';

/**
 * - `passed`: the rule measured the page and did not find the defect.
 * - `failed`: the page is in this check's failing addresses for the fix.
 * - `unknown`: asked for, and not decided (a timeout, an unread page, a refusal, an indeterminate
 *   measurement).
 * - `retired`: redirected, excluded or gone.
 * - `not_rechecked`: this check did not visit it, or did not measure it.
 */
export type OriginalStatus = 'passed' | 'failed' | 'unknown' | 'retired' | 'not_rechecked';

/**
 * - `verified`: every original passed.
 * - `reopened`: the previous state was `verified`, and an original fails again.
 * - `partial`: anything else measured under the originals' rule version.
 * - `incomparable`: the rule version differs.
 */
export type RepairState = 'verified' | 'reopened' | 'partial' | 'incomparable';

export interface Observation {
  url: string;
  status: OriginalStatus;
}

export interface PartitionInput {
  originals: readonly string[];
  originals_rule_version: number;
  /** The rule version this check measured under. */
  rule_version: number;
  /** One for each original; those of other addresses count only where they failed. */
  observations: readonly Observation[];
  /** The state of the check before, at the same generation; null when there is none. */
  previous: RepairState | null;
}

/** The four lists and the count a `fix_rechecks` row stores, each list in byte order. */
export interface RecheckLists {
  failed_urls: string[];
  unknown_urls: string[];
  retired_urls: string[];
  not_rechecked_urls: string[];
  /** Failing addresses outside the originals: a count, never a list. */
  new_failures: number;
}

export interface Partition extends RecheckLists {
  state: RepairState;
}

export function partitionOriginals(input: PartitionInput): Partition {
  const { originals, observations } = input;
  const own = new Set(originals);
  if (own.size === 0) throw new Error('partitionOriginals: there are no originals');
  if (own.size !== originals.length) {
    throw new Error('partitionOriginals: an original is listed twice');
  }
  const status = new Map<string, OriginalStatus>();
  for (const o of observations) {
    const seen = status.get(o.url);
    if (seen !== undefined) {
      throw new Error(
        seen === o.status
          ? `partitionOriginals: ${o.url} is reported twice`
          : `partitionOriginals: ${o.url} is reported ${seen} and ${o.status}`,
      );
    }
    status.set(o.url, o.status);
  }
  const missing = originals.find((u) => !status.has(u));
  if (missing !== undefined) throw new Error(`partitionOriginals: ${missing} has no status`);

  if (input.originals_rule_version !== input.rule_version) {
    return {
      state: 'incomparable',
      failed_urls: [],
      unknown_urls: addressList(originals),
      retired_urls: [],
      not_rechecked_urls: [],
      new_failures: 0,
    };
  }
  const having = (s: OriginalStatus) => addressList(originals.filter((u) => status.get(u) === s));
  const failed_urls = having('failed');
  const allPassed = originals.every((u) => status.get(u) === 'passed');
  return {
    state: allPassed
      ? 'verified'
      : input.previous === 'verified' && failed_urls.length > 0
        ? 'reopened'
        : 'partial',
    failed_urls,
    unknown_urls: having('unknown'),
    retired_urls: having('retired'),
    not_rechecked_urls: having('not_rechecked'),
    new_failures: observations.filter((o) => o.status === 'failed' && !own.has(o.url)).length,
  };
}

/** Whether a stored row says that every original passed: none of its lists names one. */
export const everyOriginalPassed = (r: Omit<RecheckLists, 'new_failures'>): boolean =>
  r.failed_urls.length === 0 &&
  r.unknown_urls.length === 0 &&
  r.retired_urls.length === 0 &&
  r.not_rechecked_urls.length === 0;
