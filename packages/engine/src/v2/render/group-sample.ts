/**
 * The graded phase's picks behind the Readable-point switch (readable-design.md §2.2, CTO note 058
 * condition 1): render/sample.ts `selectRenders` with the Readable groups (readable-groups.ts) in place
 * of templates for its second step. In order, until `maxRenders`:
 *
 *   1. PAGES_PER_FIX_TEMPLATE pages of each template that carries an open client-rendered fix (fixes
 *      name crawl templates, so this step reads template keys, as selectRenders does);
 *   2. one page of every group none of whose pages is picked yet, largest group first;
 *   3. the highest-PageRank pages not yet picked.
 *
 * Within a template or a group, pages go by PageRank, highest first; ties by URL, then group or template
 * key. The pool is the candidates the caller passes: with the switch on, every graded page of the
 * finished crawl (build/plan.ts `renderCandidates`), not the crawler-test sample. `groups` gives each
 * candidate's group by URL; a candidate it does not name is its own template's group.
 */
import {
  oncePerUrl,
  PAGES_PER_FIX_TEMPLATE,
  renderable,
  type PickedFor,
  type RenderCandidate,
  type SampledPage,
} from './sample.js';

const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const byPagerank = (a: RenderCandidate, b: RenderCandidate): number =>
  (b.pagerank_share ?? -1) - (a.pagerank_share ?? -1);

export function selectGroupRenders(
  candidates: readonly RenderCandidate[],
  groups: ReadonlyMap<string, string>,
  openFixTemplates: readonly string[],
  maxRenders: number,
): SampledPage[] {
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

  const picked: SampledPage[] = [];
  const taken = new Set<string>();
  const covered = new Set<string>();
  const take = (p: RenderCandidate, picked_for: PickedFor) => {
    if (picked.length >= maxRenders || taken.has(p.url)) return;
    taken.add(p.url);
    covered.add(groupOf(p));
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
  for (const key of largestFirst) if (!covered.has(key)) take(byGroup.get(key)![0]!, 'template');
  for (const p of pool) take(p, 'pagerank');
  return picked;
}
