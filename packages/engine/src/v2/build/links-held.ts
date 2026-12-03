/**
 * The pages whose links the record does not hold in full (e1 note 031): those that answered 200 as
 * HTML with more distinct links (`links_out`) than the edges held from them. Counted when the check
 * is built, into `coverage.links_not_all_held`, so a screen that says it reads one number rather than
 * the whole link graph. The web's `linksNotAllHeld` (apps/web/lib/v2/view/segment/links-facts.ts)
 * counts a check stored before this from its edges, by the same rule; links-held.test.ts and the web's
 * links-held tests hold the two equal.
 *
 * The worker records a page's links from the URL its request ended at, in this engine's spelling
 * (`canonicalizeUrl`), and counts in `links_out` each distinct link to another URL, a link to the
 * page itself left out; the links held are counted the same way here. A page whose reader stopped
 * (`links_read` false) is tested the same way, its `links_out` a floor; one that stopped having found
 * none shows nothing.
 */
import type { LinkEdge, PageResult } from '@crawlmouse/types/v2';
import { canonicalizeUrl } from '../../url-canonical.js';

const spell = (u: string): string => {
  try {
    return canonicalizeUrl(u);
  } catch {
    return u;
  }
};

export function linksNotAllHeldCount(
  pages: readonly Pick<
    PageResult,
    'url' | 'final_url' | 'status_code' | 'is_html' | 'links_read' | 'links_out'
  >[],
  edges: readonly Pick<LinkEdge, 'from_url' | 'to_url'>[],
): number {
  const held = new Map<string, Set<string>>();
  for (const e of edges) {
    if (e.from_url === e.to_url) continue;
    const to = held.get(e.from_url) ?? new Set<string>();
    to.add(e.to_url);
    held.set(e.from_url, to);
  }
  return pages.filter((p) => {
    if (p.status_code !== 200 || !p.is_html) return false;
    if (!p.links_read && p.links_out === 0) return false;
    const from = new Set([p.url, spell(p.url)]);
    if (p.final_url !== null) [p.final_url, spell(p.final_url)].forEach((u) => from.add(u));
    const to = new Set([...from].flatMap((u) => [...(held.get(u) ?? [])]));
    return p.links_out > to.size;
  }).length;
}
