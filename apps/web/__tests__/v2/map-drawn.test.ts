import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MapSvg, drawnPositions } from '../../components/v2/map/MapSvg';
import {
  BAND_ANCHOR,
  MAP_VIEWBOX,
  layoutMap,
  nodeRadius,
  type LayoutNode,
} from '../../lib/v2/map-layout';

const node = (
  id: string,
  parent: string | null,
  depth: number | null,
  kind: LayoutNode['kind'] = 'page',
): LayoutNode => ({
  id,
  parent,
  depth,
  kind,
  via: parent ? 'link' : null,
});

describe('where a page not yet laid out is drawn', () => {
  // Listed deepest first, so the order the pages are given in cannot help.
  const nodes = [
    node('product', 'collection', 2),
    node('collection', 'home', 1),
    node('home', null, 0),
    node('orphan', null, null, 'orphan'),
  ];
  const home = { x: 400, y: 300 };

  it('is drawn at its nearest laid-out ancestor, a grandchild included', () => {
    const at = drawnPositions(nodes, { home });
    expect(at.get('collection')).toEqual(home);
    expect(at.get('product')).toEqual(home);
  });

  it('is drawn at the band only when no link reaches it', () => {
    const at = drawnPositions(nodes, { home });
    expect(at.get('orphan')).toEqual(BAND_ANCHOR);
  });

  it('is drawn at its own place once it has one', () => {
    const own = { x: 10, y: 20 };
    expect(drawnPositions(nodes, { home, product: own }).get('product')).toEqual(own);
  });
});

describe('the map’s box holds every page it draws (#608 c)', () => {
  const site = (linked: number, orphans: number) => [
    node('home', null, 0),
    ...Array.from({ length: linked }, (_, i) =>
      i < 20 ? node(`p${i}`, 'home', 1) : node(`p${i}`, `p${i % 20}`, 2),
    ),
    ...Array.from({ length: orphans }, (_, i) => node(`o${i}`, null, null, 'orphan')),
  ];
  const boxOf = (nodes: LayoutNode[], positions: ReturnType<typeof layoutMap>) =>
    /viewBox="0 0 (\d+) (\d+)"/
      .exec(renderToStaticMarkup(createElement(MapSvg, { nodes, positions })))!
      .slice(1)
      .map(Number);
  const bottomOf = (nodes: LayoutNode[], positions: ReturnType<typeof layoutMap>) =>
    Math.max(...nodes.map((n) => positions[n.id]!.y + nodeRadius(n)));

  it('keeps the stage’s own size for a map that fits it', () => {
    const nodes = site(60, 7);
    expect(boxOf(nodes, layoutMap(nodes))).toEqual([MAP_VIEWBOX.width, MAP_VIEWBOX.height]);
  });

  it('grows down for a map whose orphan band pushes pages below the stage', () => {
    const nodes = site(60, 900);
    const positions = layoutMap(nodes);
    const bottom = bottomOf(nodes, positions);
    expect(bottom).toBeGreaterThan(MAP_VIEWBOX.height);
    const [width, height] = boxOf(nodes, positions);
    expect(width).toBe(MAP_VIEWBOX.width);
    expect(height).toBeGreaterThan(bottom);
  });
});
