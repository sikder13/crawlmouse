import type { LayoutNode, Point } from '../map-layout';
import type { CrawlState } from '../progress';

/**
 * The running check's map (Running 3, note 031): what it draws, from the stream's state.
 *
 * Today's map (LiveMap, `layoutInput`) draws only pages read that a link reaches. The approved file
 * draws every page the check knows of: a page is on the map from the moment a link to it is found,
 * hollow, and fills in when it is read; a page read before any link to it was found (from the
 * sitemap) sits apart, in the layout's band, until one is. The layout itself is unchanged: a page
 * with no parent goes in the band (packages/engine/src/v2/layout/force-layout.ts).
 */

/** A site's home page: the origin, with or without its slash (map-layout.ts, HOME). */
const HOME = /^https?:\/\/[^/?#]+\/?$/;

export interface RunMapInput {
  /** Read pages first, in the order they were read, then pages found and not read yet. */
  input: LayoutNode[];
  /** The pages read. */
  read: ReadonlySet<string>;
  /** Pages read that answered with an error status. */
  errors: ReadonlySet<string>;
}

export function runLayoutInput(state: CrawlState): RunMapInput {
  const read = new Set(state.nodes.map((n) => n.url));
  const parentOf = new Map<string, string | null>();
  const via = new Map<string, 'link' | 'javascript' | null>();
  const kind = new Map<string, LayoutNode['kind']>();
  const order: string[] = [];
  for (const n of state.nodes) {
    order.push(n.url);
    kind.set(n.url, n.kind);
    const first = state.first_links[n.url];
    parentOf.set(n.url, first?.from ?? n.from ?? null);
    via.set(n.url, first?.via ?? n.via ?? null);
  }
  for (const [url, l] of Object.entries(state.first_links)) {
    if (read.has(url)) continue;
    order.push(url);
    kind.set(url, 'page');
    parentOf.set(url, l.from);
    via.set(url, l.via);
  }
  const known = new Set(order);
  const depth = new Map<string, number | null>();
  const depthOf = (url: string): number | null => {
    if (depth.has(url)) return depth.get(url)!;
    depth.set(url, null); // a cycle reads as unreached
    let d: number | null = null;
    if (HOME.test(url) && read.has(url)) d = 0;
    else {
      const p = parentOf.get(url);
      if (p && known.has(p)) {
        const up = depthOf(p);
        d = up === null ? null : up + 1;
      }
    }
    depth.set(url, d);
    return d;
  };
  const input = order.map((id): LayoutNode => {
    const d = depthOf(id);
    const p = parentOf.get(id) ?? null;
    return {
      id,
      // Only a page a link path from the home page reaches hangs from its parent; the rest go in the band.
      parent: d !== null && d > 0 && p !== null ? p : null,
      depth: d,
      kind: kind.get(id) ?? 'page',
      via: via.get(id) ?? null,
    };
  });
  const errors = new Set(
    state.fetches
      .filter((f) => f.purpose === 'crawl' && f.status >= 400 && read.has(f.url))
      .map((f) => f.url),
  );
  return { input, read, errors };
}

/** How a page is drawn, by its place in the site: the file's four sizes (home, section, page, deeper). */
export type Tier = 0 | 1 | 2 | 3;

/** The file's radii, in CSS pixels, wide and on a phone, by tier. */
export const RUN_RADII: readonly [readonly number[], readonly number[]] = [
  [6, 4, 3, 2.2],
  [4.8, 3.3, 2.6, 1.9],
];

export type Look = 'hollow' | 'read' | 'no_link' | 'error';

export interface SceneNode {
  id: string;
  at: Point;
  tier: Tier;
  look: Look;
}

export interface SceneEdge {
  /** The page the link reaches. */
  id: string;
  /** The page the link is on. */
  parent: string;
  from: Point;
  to: Point;
  javascript: boolean;
}

/**
 * What the map paints from a layout: each page that has a position, and the link to it from the
 * page it hangs from. A page with no position yet (its layout has not landed) is not painted, so
 * the count of painted pages is the count of pages the map shows.
 */
export function runScene(
  map: RunMapInput,
  positions: Readonly<Record<string, Point>>,
): { nodes: SceneNode[]; edges: SceneEdge[] } {
  const children = new Map<string, number>();
  for (const n of map.input)
    if (n.parent) children.set(n.parent, (children.get(n.parent) ?? 0) + 1);
  const nodes: SceneNode[] = [];
  const edges: SceneEdge[] = [];
  for (const n of map.input) {
    const at = Object.hasOwn(positions, n.id) ? positions[n.id] : undefined;
    if (!at) continue;
    const tier: Tier =
      n.depth === 0 ? 0 : n.depth === 1 ? ((children.get(n.id) ?? 0) >= 3 ? 1 : 2) : 3;
    const read = map.read.has(n.id);
    const look: Look = !read
      ? 'hollow'
      : map.errors.has(n.id)
        ? 'error'
        : n.depth === null
          ? 'no_link'
          : 'read';
    nodes.push({ id: n.id, at, tier, look });
    const from = n.parent && Object.hasOwn(positions, n.parent) ? positions[n.parent] : undefined;
    if (from)
      edges.push({ id: n.id, parent: n.parent!, from, to: at, javascript: n.via === 'javascript' });
  }
  return { nodes, edges };
}
