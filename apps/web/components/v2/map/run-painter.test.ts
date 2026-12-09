import { beforeAll, describe, expect, it } from 'vitest';
import type { SceneEdge, SceneNode } from '../../../lib/v2/view/run-map';
import { RunPainter, sections, type Colours } from './run-painter';

/**
 * The painter against a 2D context that records what it is asked to draw: jsdom has no canvas. The
 * count under test is `painted`, the pages the paint drew, which the map writes to the canvas as
 * data-v2-drawn-nodes; the glow is drawn with fillRect and is not counted (note 031: a check that
 * passed on the glow alone shipped a blank map).
 */

beforeAll(() => {
  if (typeof globalThis.Path2D === 'undefined') {
    class FakePath {
      moveTo() {}
      lineTo() {}
      arc() {}
    }
    globalThis.Path2D = FakePath as unknown as typeof Path2D;
  }
});

function fakeContext() {
  const calls = { arc: 0, fillRect: 0 };
  const noop = () => {};
  const ctx = {
    canvas: { width: 0, height: 0 },
    calls,
    setTransform: noop,
    clearRect: noop,
    stroke: noop,
    setLineDash: noop,
    fill: noop,
    beginPath: noop,
    save: noop,
    restore: noop,
    translate: noop,
    scale: noop,
    moveTo: noop,
    lineTo: noop,
    clip: noop,
    arc: () => {
      calls.arc++;
    },
    fillRect: () => {
      calls.fillRect++;
    },
    createRadialGradient: () => ({ addColorStop: noop }),
    measureText: (t: string) => ({ width: t.length * 7 }),
    strokeText: noop,
    fillText: noop,
    font: '',
    textBaseline: 'top',
    lineJoin: 'round',
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: 'butt',
    strokeStyle: '',
    fillStyle: '',
  };
  return ctx as unknown as CanvasRenderingContext2D & { calls: typeof calls };
}

const C: Colours = {
  edge: '#c9d4e4',
  node: '#5a6880',
  hub: '#0e1a2f',
  acc: '#f0602a',
  js: '#a86a00',
  bad: '#b42335',
  s1: '#ffffff',
  fg2: '#33425c',
  glow: '26,99,201',
  font: 'sans-serif',
};

const scene = (n: number): { nodes: SceneNode[]; edges: SceneEdge[] } => {
  const nodes: SceneNode[] = Array.from({ length: n }, (_, i) => ({
    id: `p${i}`,
    at: { x: 100 + i * 5, y: 200 },
    tier: i === 0 ? 0 : 3,
    look: i % 3 === 0 ? 'read' : 'hollow',
  }));
  const edges: SceneEdge[] = nodes.slice(1).map((x) => ({
    id: x.id,
    parent: 'p0',
    from: nodes[0]!.at,
    to: x.at,
    javascript: false,
  }));
  return { nodes, edges };
};

const painter = () => {
  const p = new RunPainter(fakeContext(), fakeContext(), C);
  p.resize(1200, 500, 1);
  return p;
};

describe('the running map’s painter', () => {
  it('a map opened mid-check paints every page so far at once (note 031, fix 1)', () => {
    const p = painter();
    p.update(scene(120), 1000, true);
    p.paint(1000, false);
    expect(p.painted).toBe(120);
    expect(p.moving(1000)).toBe(false);
  });

  it('pages that arrive while it runs land, and are counted, as they land', () => {
    const p = painter();
    p.update(scene(10), 0, true);
    p.update(scene(14), 5000, false);
    p.paint(4999, false);
    expect(p.painted).toBe(10);
    p.paint(5000 + 2000, false);
    expect(p.painted).toBe(14);
    expect(p.moving(5000)).toBe(true);
  });

  it('with reduced motion every paint is the map as it is, nothing mid-way (note 031, fix 2)', () => {
    const p = painter();
    p.update(scene(3), 0, true);
    p.update(scene(30), 10, false);
    // A still paint at the very moment they arrived shows them all, settled.
    p.paint(10, true);
    expect(p.painted).toBe(30);
  });

  it('a page that leaves the scene leaves the map', () => {
    const p = painter();
    p.update(scene(8), 0, true);
    p.update(scene(5), 100, true);
    p.paint(100, true);
    expect(p.painted).toBe(5);
  });
});

describe('the sections the map names', () => {
  // A home page, five sections with 6, 5, 4, 3 and 2 pages under them.
  const site = (spread = 180) => {
    const nodes: SceneNode[] = [
      { id: 'https://e.test/', at: { x: 580, y: 280 }, tier: 0, look: 'read' },
    ];
    const edges: SceneEdge[] = [];
    [6, 5, 4, 3, 2].forEach((k, s) => {
      const sec = `https://e.test/s${s}`;
      const at = { x: 200 + s * spread, y: 200 + (s % 2) * (spread * 0.9) };
      nodes.push({ id: sec, at, tier: k >= 3 ? 1 : 2, look: 'read' });
      edges.push({
        id: sec,
        parent: 'https://e.test/',
        from: nodes[0]!.at,
        to: at,
        javascript: false,
      });
      for (let i = 0; i < k; i++) {
        const id = `${sec}/p${i}`;
        const p = { x: at.x + 20 * Math.cos(i), y: at.y + 20 * Math.sin(i) };
        nodes.push({ id, at: p, tier: 3, look: 'read' });
        edges.push({ id, parent: sec, from: at, to: p, javascript: false });
      }
    });
    return { nodes, edges };
  };

  it('names the four with the most pages under them, three or more, by the last part of the path', () => {
    expect(sections(site(), 4)).toEqual([
      { id: 'https://e.test/s0', text: 's0', count: '6' },
      { id: 'https://e.test/s1', text: 's1', count: '5' },
      { id: 'https://e.test/s2', text: 's2', count: '4' },
      { id: 'https://e.test/s3', text: 's3', count: '3' },
    ]);
    expect(sections(site(), 2).map((s) => s.text)).toEqual(['s0', 's1']);
  });

  it('places each name where it overlaps no other, inside the drawing area', () => {
    const p = painter();
    // Sections 14px apart: the first place each would take is the one its neighbour took.
    p.update(site(14), 0, true);
    p.paint(0, true);
    expect(p.labels).toBeGreaterThan(1);
    expect(p.labels).toBeLessThanOrEqual(4);
    const boxes = (p as unknown as { placed: { x: number; y: number; w: number; h: number }[] })
      .placed;
    for (const [i, a] of boxes.entries()) {
      expect(a.x).toBeGreaterThanOrEqual(2);
      expect(a.y).toBeGreaterThanOrEqual(2);
      expect(a.x + a.w).toBeLessThanOrEqual(1198);
      expect(a.y + a.h).toBeLessThanOrEqual(498);
      for (const b of boxes.slice(i + 1)) {
        const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
        expect(apart).toBe(true);
      }
    }
  });
});
