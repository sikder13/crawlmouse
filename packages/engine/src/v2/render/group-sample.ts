/**
 * The graded phase's picks behind the Readable-point switch (readable-design.md §2.2, CTO notes 058
 * condition 1 and 059): render/sample.ts `selectRenders`' first step, then the Readable groups
 * (readable-groups.ts) in place of templates. In order, until `maxRenders`:
 *
 *   1. PAGES_PER_FIX_TEMPLATE pages of each template that carries an open client-rendered fix (fixes
 *      name crawl templates, so this step reads template keys, as selectRenders does);
 *   2. every large group (one holding READABLE_FLOOR.large_group_share or more of the graded pages)
 *      up to min(READABLE_FLOOR.large_group_min_measured, its pages) picks, largest first
 *      (`large_group`), so the 25 renders can meet the large-group floor even on a site with more
 *      groups than renders (CTO note 060);
 *   3. round 1: one page of every group none of whose pages is picked yet, largest group first
 *      (`template`);
 *   4. round 2, 3, …: one more page to each group that has fewer than that many picked and a page
 *      left, groups in the same order, largest first (`group_round`), until the cap or no page is left.
 *
 * One render of a group is one page's share, and inside groups the panel measured more than once the
 * shares spread widely (CTO note 059), so the renders left after round 1 go to the groups by size
 * rather than by PageRank. Within a template or a group, pages go by PageRank, highest first; ties by
 * URL, then group or template key. A URL is picked at most once. The pool is the candidates the caller
 * passes: with the switch on, every graded page of the finished crawl (build/plan.ts
 * `renderCandidates`), not the crawler-test sample. `groups` gives each candidate's group by URL; a
 * candidate it does not name is its own template's group.
 */
import { READABLE_FLOOR } from '../build/readable-point.js';
import {
  oncePerUrl,
  PAGES_PER_FIX_TEMPLATE,
  renderable,
  type PickedFor,
  type RenderCandidate,
} from './sample.js';

/**
 * Why a page was picked: selectRenders' reasons, `large_group` for a large group's first picks, and
 * `group_round` for a group's page in round 2 or later.
 */
export type GroupPickedFor = PickedFor | 'large_group' | 'group_round';

export interface GroupSampledPage {
  url: string;
  template_key: string;
  picked_for: GroupPickedFor;
}

const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const byPagerank = (a: RenderCandidate, b: RenderCandidate): number =>
  (b.pagerank_share ?? -1) - (a.pagerank_share ?? -1);

export function selectGroupRenders(
  candidates: readonly RenderCandidate[],
  groups: ReadonlyMap<string, string>,
  openFixTemplates: readonly string[],
  maxRenders: number,
): GroupSampledPage[] {
  if (!Number.isInteger(maxRenders) || maxRenders < 0) {
    throw new RangeError(`maxRenders must be a whole number of renders, got ${maxRenders}`);
  }
  const barred = new Set(candidates.filter((p) => !renderable(p)).map((p) => p.url));
  const pool = oncePerUrl(candidates.filter((p) => !barred.has(p.url))).sort(byPagerank);
  const groupOf = (p: RenderCandidate) => groups.get(p.url) ?? p.template_key;
  const listed = (key: (p: RenderCandidate) => string) => {
    const out = new Map<string, RenderCandidate[]>();
    for (const p of pool) out.set(key(p), [...(out.get(key(p)) ?? []), p]);
    return out;
  };
  const templates = listed((p) => p.template_key);
  const byGroup = listed(groupOf);

  const picked: GroupSampledPage[] = [];
  const taken = new Set<string>();
  const inGroup = new Map<string, number>();
  const take = (p: RenderCandidate, picked_for: GroupPickedFor) => {
    if (picked.length >= maxRenders || taken.has(p.url)) return;
    taken.add(p.url);
    inGroup.set(groupOf(p), (inGroup.get(groupOf(p)) ?? 0) + 1);
    picked.push({ url: p.url, template_key: p.template_key, picked_for });
  };

  const fixes = new Set(openFixTemplates);
  for (const key of [...templates.keys()].filter((k) => fixes.has(k)).sort(order)) {
    const pages = templates.get(key)!;
    for (let i = 0; i < Math.min(PAGES_PER_FIX_TEMPLATE, pages.length); i += 1) {
      take(pages[i]!, 'open_fix');
    }
  }
  const largestFirst = [...byGroup.keys()].sort(
    (a, b) => byGroup.get(b)!.length - byGroup.get(a)!.length || order(a, b),
  );
  // A large group takes its floor's renders first: its size is counted over the graded candidates,
  // the population the floor reads (build/readable-point.ts), whether or not each may be rendered.
  const graded = oncePerUrl(
    candidates.filter((p) => p.kind === 'content' && p.status_code === 200 && p.is_html),
  );
  const gradedIn = new Map<string, number>();
  for (const p of graded) {
    const key = groupOf(p);
    gradedIn.set(key, gradedIn.has(key) ? gradedIn.get(key)! + 1 : 1);
  }
  for (const key of largestFirst) {
    const pages = gradedIn.has(key) ? gradedIn.get(key)! : 0;
    if (pages < READABLE_FLOOR.large_group_share * graded.length) continue;
    // A group with fewer renderable pages gives all it has: the loop ends with its pages.
    for (const p of byGroup.get(key)!) {
      if ((inGroup.get(key) ?? 0) >= READABLE_FLOOR.large_group_min_measured) break;
      take(p, 'large_group');
    }
  }
  // Round r gives each group with fewer than r picks its next unpicked page, largest group first.
  // A round can take nothing (every group with a page left already holds that many) while a later
  // one still can, so the rounds stop when no group has a page left, not at an empty round.
  const left = () => largestFirst.some((k) => byGroup.get(k)!.some((p) => !taken.has(p.url)));
  for (let round = 1; picked.length < maxRenders && left(); round += 1) {
    for (const key of largestFirst) {
      if ((inGroup.get(key) ?? 0) >= round) continue;
      const next = byGroup.get(key)!.find((p) => !taken.has(p.url));
      if (next !== undefined) take(next, round === 1 ? 'template' : 'group_round');
    }
  }
  return picked;
}
