/**
 * The demo's link map: the example's pages laid out from its templates, seeded so every render
 * draws the same map. Counts come from the caller (the check's templates, orphans and
 * JavaScript-only pages); the positions are a drawing, as the product's own generated graph is.
 */
export interface MapNode {
  x: number;
  y: number;
  r: number;
  kind: 'hub' | 'n' | 'js' | 'orphan';
  /** The parent the edge is drawn from; null for the homepage and orphans. */
  parent: number | null;
  /** Crawl order. */
  order: number;
}

export interface MapShape {
  /** Pages of the largest listing template (collections), linked from the homepage. */
  listings: number;
  /** Pages linked from the homepage directly that are not listings (blog posts). */
  direct: number;
  /** Pages under the listings (products). */
  leaves: number;
  orphans: number;
  jsOnly: number;
}

const CX = 330;
const CY = 215;
/** Where the orphans sit: the map's edges, away from every branch. */
const ORPHAN_SPOTS: readonly (readonly [number, number])[] = [
  [520, 40],
  [580, 78],
  [500, 96],
  [56, 58],
  [40, 110],
  [590, 360],
  [70, 380],
  [610, 220],
  [30, 240],
];

export function linkMap(shape: MapShape, seed0 = 7): MapNode[] {
  let seed = seed0;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  type Raw = Omit<MapNode, 'order' | 'parent'> & { p: number | null; d: number; a?: number };
  const raw: Raw[] = [];
  const add = (o: Raw) => raw.push(o) - 1;
  const home = add({ x: CX, y: CY, r: 7, kind: 'hub', p: null, d: 0 });
  const listings: number[] = [];
  for (let i = 0; i < shape.listings; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / shape.listings;
    const big = i % 10 === 0;
    listings.push(
      add({
        x: CX + 92 * Math.cos(a),
        y: CY + 92 * Math.sin(a) * 0.92,
        r: big ? 5 : 3.2,
        kind: big ? 'hub' : 'n',
        p: home,
        d: 1,
        a,
      }),
    );
  }
  for (let i = 0; i < shape.direct; i++) {
    const a = -1.05 + i * 0.075;
    add({
      x: CX + 150 * Math.cos(a) + 40,
      y: CY + 150 * Math.sin(a) * 0.92,
      r: 2.6,
      kind: 'n',
      p: home,
      d: 2,
    });
  }
  const jsEvery = shape.jsOnly > 0 ? Math.max(1, Math.floor(shape.leaves / shape.jsOnly)) : 0;
  let js = 0;
  for (let i = 0; i < shape.leaves; i++) {
    const parent = listings.length ? listings[i % listings.length]! : home;
    const pa = raw[parent]!.a ?? 0;
    const a = pa + (rnd() - 0.5) * 0.14;
    const rr = 150 + rnd() * 58;
    const isJs = jsEvery > 0 && js < shape.jsOnly && i % jsEvery === jsEvery - 1;
    if (isJs) js++;
    add({
      x: CX + rr * Math.cos(a),
      y: CY + rr * Math.sin(a) * 0.92,
      r: 2.3,
      kind: isJs ? 'js' : 'n',
      p: parent,
      d: isJs ? 9 : 2,
    });
  }
  for (let i = 0; i < shape.orphans; i++) {
    const [x, y] = ORPHAN_SPOTS[i % ORPHAN_SPOTS.length]!;
    add({ x, y, r: 3.4, kind: 'orphan', p: null, d: 10 });
  }
  const order = raw
    .map((n, i) => ({ n, i }))
    .sort(
      (a, b) =>
        a.n.d - b.n.d ||
        (a.n.x - CX) ** 2 + (a.n.y - CY) ** 2 - ((b.n.x - CX) ** 2 + (b.n.y - CY) ** 2),
    )
    .map((x) => x.i);
  const rank = new Map(order.map((i, k) => [i, k]));
  return raw.map((n, i) => ({
    x: Math.round(n.x * 10) / 10,
    y: Math.round(n.y * 10) / 10,
    r: n.r,
    kind: n.kind,
    parent: n.p,
    order: rank.get(i)!,
  }));
}
