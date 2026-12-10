import type { Tier } from '../../entitlement-v2';

/**
 * Whether the reader sees the Pro designs at /dashboard and /reports: a personal account whose tier
 * is Pro now, which is Pro, a running trial, and a failed payment inside its grace. A trial that has
 * ended reads as Free and keeps the Free pages; an agency account keeps its own.
 */
export function seesProPages(v: { tier: Tier; kind: 'personal' | 'agency' }): boolean {
  return v.kind === 'personal' && v.tier === 'pro';
}
